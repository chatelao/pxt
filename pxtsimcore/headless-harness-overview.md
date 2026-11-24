# The headless test harness, in outline

This is a short tour of the headless test harness for a first read. The harness is a design, and
most of it is not built yet. What exists today is `pxt simtest`, which runs a program in a Node `vm`
context on the virtual host and compares its serial output with the `// @serial:` lines in the test,
as `README.md` describes. The rest of this page describes the design in the present tense.
`headless-harness.md` beside this file is the full design, and its Status section says which parts
exist. The last section says what else to read.

## What it is for

The harness tests a MakeCode program by running it headless, on the virtual host with no board view.
A test is a project plus a scenario, a `<name>.scenario.json` file in the project. The scenario
schedules inputs at frame numbers, such as a click on `button-a` at frame 10 or a `light-level` of
180 from frame 0. It asserts on what the run recorded at the frames it names, such as a
`display.show` event or the value of the `display` channel. The run writes `<name>.trace.jsonl`
beside the scenario, with one record per frame holding the channels that changed and the events that
fired. At the same pxt-core, target and dependency versions, the same program, scenario and seed
give the same trace, byte for byte, from `pxt simtest`, from a Node caller and from a browser
worker.

The unit of time is the simulator frame. A frame is one step of the driver, `FRAME_MS` (16 ms) of
virtual time unless the board or the scenario sets a `framePeriod`. An input is due at a frame
index, an expectation holds over a window of frame indexes, and each frame record in the trace is
one line.

## Five ideas

**Contributor.** A contributor is anything in the world that a scenario can script or a test can
observe. It declares three lists. `inputKinds()` lists the inputs it accepts, such as `button-a` or
`light-level`, each with the values it allows. `stateChannels()` lists the state it maintains, such
as `display`, each rendered as a string. `eventKinds()` lists the events it emits, such as `serial`
or `display.show`. The driver delivers an input through `apply(kind, value)`, reads the channels
through `readState()` once per frame, and collects events as the contributor calls `emit(name,
value)`. Four sources implement this one shape. They are the board, a module that a simulator
extension attaches, a program contributor that code inside the program registers, and a medium such
as the radio ether or a jacdac bus.

**Composed surface.** Before frame 0, the driver merges every contributor's lists into one composed
surface, in a fixed order. The board comes first, then modules by role, then program contributors by
key, then media by id. The board's names stay bare, like `button-a` and `display`. Every other name
is prefixed with its contributor's id, which is a module's role, a program contributor's key or a
medium's id. So the names read `slider 1.position`, `steps.count` and `ether.link board 1-board 3`.
A role, key or id that collides with another name is refused before the run with a stable error
code. The driver validates the scenario against the surface and writes the surface into the trace
header, so a trace describes itself without its scenario.

**Scenario.** A scenario sets `frames`, the run length and its one required field, and `seed`, which
seeds `host.rng()` and every random stream the driver hands out. Its `inputs` are
`{ kind, at, value }` entries, with `kind` a composed name and `at` a frame index. Its
`expectations` come in two forms over a window of frames. A level expectation names a channel and a
rendered value, and holds when the channel shows that value on every frame of the window. An arrival
expectation names an event kind and a value, and holds when such an event fires on some frame of the
window. Either form can be negated with `"not": true`, and a window can be anchored to an input or
an event instead of to frame 0. There are no ranges or tolerances. A contributor that wants a looser
check declares a quantized channel. A scenario can also carry a `staging` (the boards, attached
modules and media), a `watch` list and a `versions` pin. The same scenario can be declared in static
TypeScript with `harness.scenario(name, fields, declare)`, in a test file or in the program.
Declared in the program, it can be written in blocks, and it produces the same trace as the file.

**Trace.** The trace is a JSON Lines file, `<name>.trace.jsonl` beside the scenario. Its first line
is a header record with the seed, the frame period, the versions the run used and the composed
surface. Every later line is a frame record, `{"frame": n, "state": {...}, "events": [...]}`.
`state` contains the channels that changed since the last frame, and `events` contains the `[name,
value]` pairs emitted during the frame in emission order. Values are strings that the owning
contributor renders, such as the 25 brightness digits of the micro:bit display, and `null` marks a
channel that is absent. A committed trace is the golden that the next run is compared against. A
bulk channel, such as the Arcade screen at 9600 bytes a frame, renders as an FNV-1a 64-bit hash. For
the frame where a check on it fails, the shell writes its bytes to a file beside the scenario. The
`@serial` lines of `pxt simtest` are the values of the trace's `serial` events.

**World.** A world is one board by default. A scenario's `staging` can list several boards, each
with its own project, and the media that join them. Each board runs in its own `vm` context or
worker, and the driver steps them in lockstep on one virtual clock, in order of board id. The
platform supplies four media, the radio ether, the jacdac bus, the display shield and a spatial
world of positions. The radio ether has inputs per link, `ether.link <a>-<b>` to turn a link on or
off and `ether.strength <a>-<b>` to set its signal strength. It also has a loss model and a delay in
whole frames. Its drops come from a random stream derived from the run seed, so a flaky network
fails the same way on every run. An extension can ship a medium of its own as a DOM-free core, such
as a world of lamps that drives each board's `light-level`. Attaching and detaching are inputs too,
`<medium>.attach` and `<medium>.detach`. A module in the staging's attachments but in no medium's
starting topology is absent at first. A `bus 1.attach` at frame N makes it present, and the
program's handlers see it from frame N+1, announced the way a real jacdac device announces itself
when plugged in.

## How a run goes

The shell loads `pxtsimcore.js` and the target's `simcore.js`, installs the virtual host and the
silent audio host, and hands the driver the compiled program and the staging. The driver builds the
board, one contributor per attachment from its extension's core, and the media, and then starts the
program. A program contributor sends its declaration on the `harness` program-message channel from
its start-up code. The driver runs the program to its first frame boundary, collects those
declarations, fixes the composed surface and validates the scenario against it. Then it steps
frames. On frame N, the driver delivers the inputs due at N before that frame's handlers run, and
then runs the runtime's frame. It then calls every contributor's `readState()` once, collects the
events emitted during the frame and writes frame N's record. Every board steps before any medium
propagates, so a radio packet sent on frame N arrives on frame N+1 whichever board sent it. After
the last frame, the driver evaluates the expectations and reports a verdict for each.

Composition, dispatch and evaluation live in one shared driver in pxtsimcore, and the shells around
it stay thin. `pxt simtest` is the shell for a target developer, in a target checkout or in a
project with the target's package installed. `mkc test` is the shell for a project author with only
a project folder, and it gets the two headless bundles from the target's release. Both commands are
thin front ends over the driver running in Node, and other Node code can call the driver directly
too. A browser worker runs the same driver and returns results as worker messages. Besides running a
scenario, every shell has two more operations. The surface operation runs each program to its first
frame boundary and returns the composed surface, which is how an editor tab offers completion for
names. The save operation saves the world at a frame, or takes a save and runs on from it. The
driver never opens a file. It takes and returns bytes, and each shell decides where they are stored.

## Two ways an extension joins in

A simulator extension is listed in the target's `approvedRepoLib` with a `simx` entry naming its
iframe page. To be testable headless, that entry also names a `core`, a DOM-free JavaScript file in
the repository. As the driver loads it, the core calls `pxsim.harness.defineModule(kind, factory)`
once per kind of module, such as a slider or a servo. The factory takes an attachment's config and
the driver's `emit`, and returns a contributor. A user attaches a module under a role, such as
`slider 1`, and its names appear in the surface as `slider 1.position`. In the live editor, the
extension's iframe page can load the same core and draw its state. An extension with no `core` entry
contributes nothing to a headless run.

An extension whose simulation is the program's own logic registers from inside the program instead,
through the `harness` library in pxt-common-packages. A call such as
`harness.register("steps", "example/pxt-steps", {...})` declares a key and the three lists. From
then on, the driver posts each input due on the `harness.steps` channel before the frame's handlers
run. The library posts `{ key, state, events }` on the `harness` channel once per frame. Its
functions are `shim=TD_NOOP`, so the registration compiles to nothing on hardware. A game extension
can expose `game.score` this way, and the harness needs no knowledge of games.

Either way, the harness learns about an extension only through the lists it declares. Nothing in the
harness names a particular extension.

## Project state and the live simulator

The staging a project runs in, its boards, attachments and media, is project state. It is kept in
`staging.json` beside `pxt.json`. The live simulator starts from it, a scenario without a `staging`
field runs on it, and it travels with the project when the project is shared. Simulator extensions
read, write and subscribe to it through a request family of its own, `projstaging`. So an extension
with a topology editor can write the attachments it owns, and a testing extension gets a change
notification and sees the new surface, with neither one naming the other. In the live simulator, the
coordinator routes extension messages by that topology instead of sending each channel to every
extension iframe. A project with no `staging.json` links every extension iframe to every other.

## Recording

The live simulator draws from a seeded `host.rng()`, logs the seed at run start, and logs each
frame's clock delta. A session is then a recording, which is a scenario with the seed, a `clock`
array of per-frame deltas in milliseconds, the user's inputs as `{ kind, at, value }` entries, and
the versions record. Replaying it against the same program on the virtual host gives the same random
numbers, the same timer firings and the same trace as the session. Replayed against a changed
program, the recording drops `clock` and runs at the nominal frame period. So a bug seen in the
editor becomes a test with no retyping.

A world can also be saved at a frame boundary and restored into a fresh driver. A save is one JSON
value with the driver's state, every contributor's `saveState()` and each board's runtime state. A
shell with files writes it as `<name>.<frame>.save.json`, and an editor tab keeps it in browser
storage. Each saved form carries its own format version, and `restoreState` migrates older versions,
so a save made under an older release still loads. That lets a long session resume after a reload,
and lets a tab rewind without replaying from frame 0.

## What to read next

The full design is `headless-harness.md`. It has the exact contributor shape, the composition order
and the rules for name collisions. It gives the scenario and trace file formats with worked
examples, and the registration protocol over the `harness` channel. It also covers the media and
ether model, recording and replay, saving and restoring, and conformance. Its Status section lists
what is built. `headless-harness-plan.md` orders the remaining work into ten phases and sets out
the working agreements for the agents that build it.
