"""Runs inside the sandbox: watches how the changed code is called, then calls it again.

`record` runs the tests and keeps the arguments of calls that reach a changed function. `prepare` adds
small variations of them. `replay` makes all of those calls against whatever code is checked out and writes
down what happened. This file is copied into the sandbox, so it uses only the standard library.
"""

import ast
import copy
import inspect
import io
import json
import os
import pickle
import random
import re
import signal
import sys
import tempfile
import time
import warnings
from itertools import islice

TOOL = 4
SEEDS = 60  # calls kept for each entry point
WATCHED = 1500  # calls looked at for each changed function
INPUTS = 2000
WATCH_SECONDS = 20  # spent saving arguments, so watching cannot hold up a slow test suite
CALL_SECONDS = 1.0
VARY_SECONDS = 10
REPLAY_SECONDS = 15
LITERAL = (bool, int, float, str, bytes, list, tuple, dict, set, frozenset)
FUNCTION = (ast.FunctionDef, ast.AsyncFunctionDef)
TEST_PATH = re.compile(r"(^|/)(tests?|testing)(/|$)|(^|/)(test_[^/]*|[^/]*_test|conftest)\.py$")


# Which functions did the fix change?


def targets(source, lines):
    """Lines on which the changed functions start. A changed constant counts for every function that reads it."""
    tree = ast.parse(source)
    functions = [n for n in ast.walk(tree) if isinstance(n, FUNCTION)]
    found, names = set(), set()
    for line in lines:
        around = [f for f in functions if _start(f) <= line <= f.end_lineno]
        if around:
            found.add(_start(max(around, key=_start)))
            continue
        for node in ast.walk(tree):
            if isinstance(node, ast.Assign | ast.AnnAssign) and node.lineno <= line <= node.end_lineno:
                names |= {n.id for n in ast.walk(node) if isinstance(n, ast.Name) and isinstance(n.ctx, ast.Store)}
    # A constant may only be used to build another one.
    for _ in range(3):
        for node in ast.walk(tree):
            if isinstance(node, ast.Assign | ast.AnnAssign) and node.value and names & _reads(node.value):
                names |= {n.id for n in ast.walk(node) if isinstance(n, ast.Name) and isinstance(n.ctx, ast.Store)}
    return sorted(found | {_start(f) for f in functions if names and names & _reads(f)})


def _start(node):
    return min([node.lineno, *(d.lineno for d in node.decorator_list)])


def _reads(node):
    plain = {n.id for n in ast.walk(node) if isinstance(n, ast.Name) and isinstance(n.ctx, ast.Load)}
    return plain | {n.attr for n in ast.walk(node) if isinstance(n, ast.Attribute)}


# Saving arguments

PLAIN = (type(None), *LITERAL, type, type(ast), type(_start))


class Names:
    """Objects that a module keeps under a name, such as a marker for "no value".

    A library recognises those by identity, so they are saved by name. A copy would not be recognised.
    An object that holds something is still copied, so that one call cannot affect the next through it.
    """

    def __init__(self):
        self.known, self.modules = {}, 0

    def of(self, value):
        if isinstance(value, PLAIN) or not _empty(value):
            return None
        if len(sys.modules) != self.modules:
            self.modules = len(sys.modules)
            for module, at in list(sys.modules.items()):
                for name, held in list(getattr(at, "__dict__", {}).items()):
                    if module == "__main__" or isinstance(held, PLAIN):
                        continue
                    # Prefer the module that made it over a test that only imported it.
                    if (
                        id(held) not in self.known
                        or type(held).__module__ == module
                        or _is_test(self.known[id(held)][0])
                    ):
                        self.known[id(held)] = (module, name)
        found = self.known.get(id(value))
        # The object may have gone since, and its number may have been given to another one.
        return found if found and getattr(sys.modules.get(found[0]), found[1], None) is value else None


def _is_test(module):
    return any(part == "tests" or part.startswith(("test_", "conftest")) for part in module.split("."))


def _empty(value):
    """Whether an object has nothing in it and nowhere to keep anything: no attributes, and no built-in parent that could."""
    parents = [c for c in type(value).__mro__ if c is not object]
    written_in_python = not any(c.__flags__ & 1 << 8 for c in parents)  # built-in types are marked as unchangeable
    return (
        written_in_python
        and not getattr(value, "__dict__", None)
        and not any(c.__dict__.get("__slots__") for c in parents)
    )


NAMES = Names()


class Saver(pickle.Pickler):
    def persistent_id(self, value):
        return NAMES.of(value)


class Loader(pickle.Unpickler):
    def persistent_load(self, found):
        module, name = found
        __import__(module)
        return getattr(sys.modules[module], name)


def dump(call):
    out = io.BytesIO()
    Saver(out).dump(call)
    return out.getvalue()


def load(blob):
    return Loader(io.BytesIO(blob)).load()


# Watching the tests


class Recorder:
    def __init__(self, repo, changed):
        self.repo = os.path.realpath(repo) + os.sep
        self.wanted = set()
        for path, lines in changed.items():
            full = os.path.realpath(os.path.join(repo, path))
            try:
                with open(full, encoding="utf-8") as file:
                    self.wanted |= {(full, start) for start in targets(file.read(), lines)}
            except (OSError, SyntaxError):
                continue
        self.seen, self.calls, self.busy, self.paths = {}, {}, False, {}
        self.spent = 0.0
        self.missed = 0  # calls whose arguments could not be saved

    def start(self):
        events = sys.monitoring.events
        sys.monitoring.use_tool_id(TOOL, "goldseam")
        sys.monitoring.register_callback(TOOL, events.PY_START, self.on_start)
        sys.monitoring.set_events(TOOL, events.PY_START)

    def stop(self):
        sys.monitoring.set_events(TOOL, 0)
        sys.monitoring.free_tool_id(TOOL)

    def on_start(self, code, _offset):
        if code.co_filename not in self.paths:
            self.paths[code.co_filename] = os.path.realpath(code.co_filename)
        if (self.paths[code.co_filename], code.co_firstlineno) not in self.wanted:
            return sys.monitoring.DISABLE
        if self.busy:
            return None
        self.seen[code] = self.seen.get(code, 0) + 1
        if self.seen[code] > WATCHED or self.spent > WATCH_SECONDS:
            return sys.monitoring.DISABLE
        self.busy, began = True, time.monotonic()
        try:
            self.keep(sys._getframe(1))
        except Exception:  # noqa: BLE001 - watching must never change how a test ends
            self.missed += 1
        finally:
            self.busy = False
            self.spent += time.monotonic() - began
        return None

    def keep(self, frame):
        """Keeps the call nearest to the user, and the changed function's own call when that is public."""
        chain, at = [], frame
        while at is not None and len(chain) < 40:
            path = os.path.realpath(at.f_code.co_filename)
            if path.startswith(self.repo) and not TEST_PATH.search(path[len(self.repo) :]):
                chain.append(at)
            at = at.f_back
        public = [f for f in chain if _public(f.f_code)]
        for one in dict.fromkeys([*reversed(public), *public[:1]]):
            if self.add(one) and one is not frame:
                break
        if public and public[0] is frame:
            self.add(frame)

    def add(self, frame):
        code, values = frame.f_code, frame.f_locals
        count = code.co_argcount + code.co_kwonlyargcount
        names = code.co_varnames[:count]
        if any(n not in values for n in names):
            return False
        call = {
            "module": frame.f_globals.get("__name__"),
            "name": code.co_qualname,
            "args": [[n, values[n]] for n in names[: code.co_argcount]],
            "more": [],
            "named": {n: values[n] for n in names[code.co_argcount :]},
        }
        if code.co_flags & inspect.CO_VARARGS:
            call["more"] = list(values.get(code.co_varnames[count], ()))
            count += 1
        if code.co_flags & inspect.CO_VARKEYWORDS:
            call["named"] |= values.get(code.co_varnames[count], {})
        first = names[0] if names else ""
        if "." in code.co_qualname and (first == "cls" or code.co_name == "__init__"):
            call["args"] = call["args"][1:]
        blob = dump(call)
        if len(blob) > 20_000:
            return False
        kept = self.calls.setdefault((call["module"], call["name"]), {})
        if len(kept) < SEEDS * 5:
            kept.setdefault(blob)
        return True


def _public(code):
    name = code.co_qualname
    parts = name.split(".")
    return "<" not in name and all(not p.startswith("_") or (p.startswith("__") and p.endswith("__")) for p in parts)


# Neighbouring inputs


def nearby(value, rng, depth=0):
    """A value close to this one, of the same type."""
    if isinstance(value, bool):
        return not value
    if isinstance(value, int):
        return rng.choice([value + 1, value - 1, 0, 1, -value])
    if isinstance(value, float):
        return rng.choice([value + 1, value - 1, 0.0, -value, value / 2])
    if isinstance(value, str | bytes):
        if not value:
            return value
        i, j = rng.randrange(len(value)), rng.randrange(len(value))
        one = value[j : j + 1]
        return rng.choice(
            [
                value[:i] + value[i + 1 :],
                value[:i] + value[i : i + 1] + value[i:],
                value[:i] + one + value[i:],
                value + one,
                value[: i + 1],
                value[i:],
            ]
        )
    if isinstance(value, list | tuple) and type(value) in (list, tuple) and value:
        items, i = list(value), rng.randrange(len(value))
        how = rng.randrange(5)
        if how == 0:
            del items[i]
        elif how == 1:
            items.insert(i, copy.deepcopy(items[i]))
        elif how == 2:
            items.insert(rng.randrange(len(items) + 1), copy.deepcopy(items[i]))
        elif how == 3:
            items.append(copy.deepcopy(items[i]))
        elif depth < 2:
            items[i] = nearby(items[i], rng, depth + 1)
        return type(value)(items)
    if type(value) is dict and value:
        key = rng.choice(list(value))
        if rng.random() < 0.4:
            return {k: v for k, v in value.items() if k != key}
        return value | {key: nearby(value[key], rng, depth + 1)} if depth < 2 else value
    return value


def vary(calls):
    """The recorded calls, then variations: one or two arguments nudged, or taken from another recorded call."""
    rng, began = random.Random(7), time.monotonic()
    inputs, seen = [], set()

    def put(blob):
        if blob in seen or len(inputs) >= INPUTS:
            return False
        seen.add(blob)
        inputs.append(blob)
        return True

    seeds = {}
    for key, kept in calls.items():
        blobs = sorted(kept, key=len)
        step = max(1, len(blobs) / SEEDS)
        picked = [blobs[int(i * step)] for i in range(min(SEEDS, len(blobs)))]
        # Every entry point gets some of the time, however slow its arguments are to load.
        until = began + VARY_SECONDS / 2 * (len(seeds) + 1) / len(calls)
        good = [b for i, b in enumerate(picked) if (i < 2 or time.monotonic() < until) and _loads(b)]
        if not good:
            continue
        seeds[key] = good
        for blob in seeds[key][: max(20, INPUTS // (6 * len(calls)))]:
            put(blob)
    keys = list(seeds)
    grown = {key: [] for key in keys}
    for turn in range(INPUTS * 6):
        if len(inputs) >= INPUTS or not keys or time.monotonic() - began > VARY_SECONDS:
            break
        key = keys[turn % len(keys)]
        # Building on earlier variations reaches combinations that a single nudge cannot.
        base = rng.choice(grown[key] if grown[key] and rng.random() < 0.6 else seeds[key])
        call, other = load(base), load(rng.choice(seeds[key]))
        for _ in range(rng.choice([1, 1, 2])):
            _nudge(call, other, rng)
        blob = dump(call)
        if len(blob) < 20_000 and put(blob):
            grown[key].append(blob)
    return inputs


def _loads(blob):
    try:
        return load(blob)
    except Exception:  # noqa: BLE001 - for example a class that only exists inside a test
        return None


def _given(call, rng):
    """A value for an option that was left out: something from the other arguments, or a small plain value."""
    values = [v for _, v in call["args"]] + call["more"] + list(call["named"].values())
    parts = [x for v in values if isinstance(v, str | bytes | list | tuple) for x in v[:50]]
    parts = [x for x in parts if x is not None and isinstance(x, LITERAL)]
    if parts and rng.random() < 0.6:
        return rng.choice(parts)
    return rng.choice([0, 1, 2, True, "", " ", "a"])


def _nudge(call, other, rng):
    spots = [("args", i) for i, (_, v) in enumerate(call["args"]) if v is None or isinstance(v, LITERAL)]
    spots += [("more", i) for i, v in enumerate(call["more"]) if isinstance(v, LITERAL)]
    spots += [("named", k) for k, v in call["named"].items() if v is None or isinstance(v, LITERAL)]
    if not spots:
        return
    where, at = rng.choice(spots)
    swap = rng.random() < 0.4
    if where == "args":
        name, value = call["args"][at]
        theirs = next((v for n, v in other["args"] if n == name), value)
        call["args"][at][1] = _another(value, theirs, swap, call, rng)
    elif where == "more":
        call["more"][at] = nearby(call["more"][at], rng)
    else:
        value = call["named"][at]
        call["named"][at] = _another(value, other["named"].get(at, value), swap, call, rng)


def _another(value, theirs, swap, call, rng):
    if swap:
        return theirs
    return _given(call, rng) if value is None else nearby(value, rng)


# Making the calls


class TooSlow(BaseException):
    pass


def _alarm(*_):
    raise TooSlow


def find(module, name):
    __import__(module)
    at = sys.modules[module]
    for part in name.split("."):
        if part == "__init__":
            return at
        at = getattr(at, part)
    if isinstance(at, property):
        return at.fget
    if hasattr(at, "func") and type(at).__name__ == "cached_property":
        return at.func
    return at


def describe(value, depth=0):
    if value is None or isinstance(value, bool | int | float | str | bytes) and type(value).__module__ == "builtins":
        return repr(value)
    if depth > 4:
        return type(value).__name__
    if type(value) in (list, tuple):
        inner = ", ".join(describe(v, depth + 1) for v in value)
        return f"[{inner}]" if type(value) is list else f"({inner}{',' * (len(value) == 1)})"
    if type(value) is dict:
        return "{" + ", ".join(f"{describe(k, depth + 1)}: {describe(v, depth + 1)}" for k, v in value.items()) + "}"
    if type(value) in (set, frozenset):
        return type(value).__name__ + "(" + ", ".join(sorted(describe(v, depth + 1) for v in value)) + ")"
    if hasattr(value, "__next__"):
        return "items: " + describe(list(islice(value, 60)), depth + 1)
    kind = type(value)
    if kind.__repr__ is not object.__repr__ or kind.__str__ is not object.__str__:
        text = f"{value!r}" if kind.__repr__ is not object.__repr__ else str(value)
    else:
        shown = {k: v for k, v in getattr(value, "__dict__", {}).items() if not k.startswith("_")}
        text = f"{kind.__name__}({describe(shown, depth + 1)})"
    return re.sub(r"0x[0-9a-fA-F]{6,}", "0x", text)


def shape(call):
    """The kind of call: which function, and the type of each argument. Used to group similar changes."""
    values = [v for _, v in call["args"]] + call["more"] + list(call["named"].values())
    return f"{call['name']}({', '.join(str(v) if isinstance(v, bool) else type(v).__name__ for v in values)})"


def label(call):
    args = [describe(v) if n != "self" else "" for n, v in call["args"]]
    name = call["name"].removesuffix(".__init__")
    if call["args"] and call["args"][0][0] == "self":
        name = f"{describe(call['args'][0][1])[:300]}.{name.rpartition('.')[2]}"
        args = args[1:]
    args += [describe(v) for v in call["more"]] + [f"{k}={describe(v)}" for k, v in call["named"].items()]
    return f"{name}({', '.join(args)})"


def attempt(blob):
    """One call: what it was, how it ended, and what it did to its arguments."""
    text = kind = "?"
    signal.signal(signal.SIGALRM, _alarm)
    # It repeats, because the code being called may catch the first one.
    signal.setitimer(signal.ITIMER_REAL, CALL_SECONDS, 0.2)
    try:
        call = load(blob)
        text, kind = label(call)[:1500], shape(call)
        try:
            values = [v for _, v in call["args"]]
            result = describe(find(call["module"], call["name"])(*values, *call["more"], **call["named"]))
            # A call may do its work by changing what it was given.
            changed = [describe(v) for v in values if not hasattr(v, "__next__") and not isinstance(v, str | int)]
            seen = ["value", result[:4000], [c[:4000] for c in changed]]
        except Exception as exc:  # noqa: BLE001 - an exception is a result like any other
            seen = ["error", type(exc).__name__, []]
    except TooSlow:
        seen = ["slow", "", []]
    except BaseException as exc:  # noqa: BLE001
        seen = ["lost", type(exc).__name__, []]
    finally:
        try:
            signal.setitimer(signal.ITIMER_REAL, 0)
        except TooSlow:
            signal.setitimer(signal.ITIMER_REAL, 0)
    return [text, *seen, kind]


def record(repo, changed, out, args):
    import pytest

    with open(changed, encoding="utf-8") as file:
        watch = Recorder(repo, json.load(file))
    sys.path.insert(0, os.getcwd())
    sys.argv = ["pytest", *args]
    # A suite that runs out of time still leaves the calls seen so far.
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(1))
    watch.start()
    try:
        pytest.main(args)
    finally:
        watch.stop()
        kept = {}
        if os.path.exists(out):
            with open(out, "rb") as file:
                kept = pickle.load(file)
        for key, blobs in watch.calls.items():
            kept.setdefault(key, {}).update(blobs)
        with open(out, "wb") as file:
            pickle.dump(kept, file)
        print(
            f"\nwatched {len(watch.wanted)} functions, kept {sum(map(len, kept.values()))} calls, missed {watch.missed}"
        )


def prepare(calls, out):
    """Done once, so that every version of the code is given exactly the same calls."""
    with open(calls, "rb") as file:
        inputs = vary(pickle.load(file))
    with open(out, "wb") as file:
        pickle.dump(inputs, file)


def replay(calls, out):
    """Makes the calls in order. An interrupted call can leave the library in a broken state, so a new process follows it.

    Each result is written at once, one to a line, so running out of time loses only the calls not yet made.
    """
    with open(calls, "rb") as file:
        blobs = pickle.load(file)
    began, at = time.monotonic(), 0
    os.chdir(tempfile.mkdtemp())
    open(out, "w").close()
    while at < len(blobs) and time.monotonic() - began < REPLAY_SECONDS:
        child = os.fork()
        if not child:
            _replay_from(blobs, at, out, began)
        os.waitpid(child, 0)
        with open(out, encoding="utf-8") as file:
            done = sum(1 for _ in file)
        if done == at:  # it died without a word, for example from a crash in C code
            _write(out, ["?", "lost", "", [], "?"])
            done += 1
        at = done
    print(f"made {at} calls")


def _write(path, row):
    with open(path, "a", encoding="utf-8") as file:
        file.write(json.dumps(row) + "\n")


def _replay_from(blobs, at, out, began):
    warnings.simplefilter("ignore")
    sys.stdout = io.StringIO()
    try:
        with open(out, "a", encoding="utf-8") as file:
            for blob in blobs[at:]:
                if time.monotonic() - began > REPLAY_SECONDS:
                    break
                random.seed(1)
                try:
                    row = attempt(blob)
                except TooSlow:  # it went off just as the call ended
                    row = ["?", "slow", "", [], "?"]
                file.write(json.dumps(row) + "\n")
                file.flush()
                if row[1] in ("slow", "lost"):
                    break
    finally:
        os._exit(0)


if __name__ == "__main__":
    if sys.argv[1] == "record":
        record(*sys.argv[2:5], sys.argv[5:])
    elif sys.argv[1] == "prepare":
        prepare(*sys.argv[2:4])
    else:
        replay(*sys.argv[2:4])
