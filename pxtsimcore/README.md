# The DOM-free simulator core

The simulator is two TypeScript projects that share the `pxsim` namespace. `pxtsimcore/` is the
code that runs without a browser, such as the VM, board state, sound and the host layers.
It also contains the DOM-free core of the simulator driver.
`pxtsim/` is the code that needs the DOM, such as the embed, SVG views, Web Audio and iframes.
Consumers still load one composed `built/pxtsim.js`.

## Layout

Each directory is its own TypeScript project, and a file belongs to the project whose directory
contains it. `pxtsimcore/tsconfig.json` compiles without the `dom` lib, so a core file that uses
`document` or `window` fails to build. That build is the check that core stays DOM-free.
`pxtsim/tsconfig.json` compiles the DOM files with the `dom` libs, against `pxtsimcore.d.ts`.

- `pxtsimcore/runtime.ts` has the VM, the `Runtime` class and the board base classes.
- `pxtsimcore/host.ts`, `virtualhost.ts` and `sound/audiohost.ts` are the host layers.
- `pxtsimcore/simcoordinator.ts`, `simframe.ts` and `simtypes.ts` are the DOM-free core of the
  simulator driver.
- `pxtsim/embed.ts` receives messages from the editor and starts each run.
- `pxtsim/domhost.ts` and `sound/audiohostdom.ts` install the browser hosts.
- `pxtsim/simdriver.ts` is the `SimulatorDriver` that the editor uses to run simulators.
- `pxtsim/simframedom.ts` creates and manages the simulator iframes.
- `pxtsim/visuals/` has `BoardHost`, the breadboard, the generic parts and wiring.

The gulp `pxtsim` task builds core, then the DOM project, and concatenates the two into
`built/pxtsim.js` and `built/pxtsim.d.ts`. It also copies `globals.d.ts` to
`built/pxtsimcore-globals.d.ts`, and a target's DOM-free code compiles against
`pxtsimcore.d.ts` followed by that file. All of these ship in the pxt-core package.

## The boundary

Core uses only its own declarations, the globals in `pxtsimcore/globals.d.ts` and the
`localtypings/` files it references. It never uses anything from `pxtsim/`. `globals.d.ts`
declares by hand what browsers, workers and Node all have, such as the usual timer functions and
`console`. Globals that only some hosts have, like `requestAnimationFrame`, are typed as possibly
undefined, so core checks for them before calling.

Core gets time, timers and random numbers from `pxsim.host` and plays sound through
`pxsim.audiohost`. The serial output timestamp is the one deliberate exception. It stays on
`Date.now` because the editor's serial view shows wall-clock time.

Each project compiles to one script, so a file that uses another file while the script loads
must come after it. A `/// <reference path>` pins that order. For example, `libgeneric.ts`
references `langsupport.ts` because its `RefCollection` class extends `RefObject`.

## Host layers

`pxsim.host`, in `host.ts`, is the interface core uses for everything that differs between a
browser and Node: an environment for messaging the editor, plus a clock, timers and random numbers.
Every part has a default that works without a browser, and in the browser `pxtsim/domhost.ts`
installs an environment that posts to the parent window.

Core calls `host.clock().now()` instead of `Date.now()`, and `host.timers().setTimeout()` instead
of `setTimeout()`. To replace a part, call its setter, such as `host.setClock()`. The setter takes
only the members you want to change and fills in the rest from the defaults.

`pxsim.audiohost`, in `sound/audiohost.ts`, does the same for sound. Core plays sound through
`audiohost.audio()`, and `pxtsim/sound/audiohostdom.ts` registers the Web Audio host. Without it,
core uses a silent host. The silent host plays nothing but takes the same time as the real one, so
the music metronome still ticks.

## The virtual host

`pxsim.host.createVirtualHost()`, in `virtualhost.ts`, creates a host whose clock advances only
when the caller advances it. Timers and frames wait on a queue in virtual time, and random numbers
come from a seed, so a one-second pause takes no real time and runs with the same seed are
deterministic.

Call `use()` to install it. `advance(ms)` advances the clock and fires the timers that come due, in
order. `runUntil(done)` fires queued callbacks one at a time until `done()` is true. Both yield to
the event loop around each callback, so promises settle as they would in a browser.

The runtime normally yields after about 20 ms of host time. Virtual time does not advance inside a
busy loop, so the runtime also yields after a fixed number of checks on an unchanged clock. A stuck
headless run then times out instead of hanging Node.

## Board state and view

A board is a state and an optional view. The state, `runtime.board`, contains everything a program
can read or change, and it works the same with or without a view. The view, `runtime.boardView`,
draws the state and turns user input into state changes. Headless runs have no view, and the
runtime then skips every view call, so screenshots and recordings are no-ops.

Shims and state code access the board through the target's `board()` accessor, and only view code
uses `boardView()`. Most board states extend `CoreBoard`, which keeps the part states in
`builtinParts` and stops sound when the board is killed.

A view implements `RuntimeBoardView` from `runtime.ts`. The embed calls its `initAsync` after the
board's, and the program starts when both have resolved. State code never calls the view. It
calls `runtime.queueDisplayUpdate()`, and the runtime then calls `updateView` between steps.

A target sets `pxsim.initCurrentRuntime` to build the state and the view for each run. To run
headless, it also sets `pxsim.initHeadlessRuntime`, which builds the state alone. A view that
shows breadboard parts passes its `builtinVisuals` and the board state to `visuals.BoardHost`,
which pairs each part's view with its state in `builtinParts` by simulation behavior.

## Simulator frames

`SimulatorDriver` is what the editor uses to run simulators, and it runs in the editor page. Most
of its work needs no DOM, so that part lives in core as `SimulatorCoordinator`. The coordinator
starts and stops runs and decides when to open a second board or a simulator extension frame. It
also routes messages between frames, runs the debugger protocol and checks message origins.

The coordinator never references an iframe directly. It works through a `SimFrameHost`, which
creates, hides, removes and posts to frames, and through a `SimEnvironment`, which describes the
page and delivers its messages. `SimFrameHost` is in `simframe.ts`, and `SimEnvironment` is in
`simcoordinator.ts`. In the browser, `pxtsim/simframedom.ts` implements `SimFrameHost` with
iframes. `SimulatorDriver` in `pxtsim/simdriver.ts` is a subclass of the coordinator that can also
loan a simulator iframe to another part of the page.

## Target core bundles

A target ships a DOM-free simulator bundle by adding `sim/tsconfig.core.json`. It compiles the
`sim/core/` folder to `built/simcore.js`, against `pxtsimcore.d.ts` and `pxtsimcore-globals.d.ts`
and without the `dom` lib. `sim/tsconfig.json` then compiles only the view files, against
`pxtsim.d.ts` and the core bundle's `.d.ts`, and lists `../built/simcore.js` under `prepend`.

`prepend` is a pxt key, not a TypeScript one, and only `tsconfig.json` may use it. After the
compile, pxt concatenates the prepended files ahead of the output, and their `.d.ts` files ahead of
the declarations. So `built/sim.js` is `simcore.js` followed by the view code, and the browser
loads it as before. `pxt buildtarget` and `pxt rebundle` build the core config first. A sim
installed as an npm package at `node_modules/pxt-<target>-sim` writes to its own `./built/`, and
pxt copies the outputs into the target's `built/`.

pxt-common-packages uses the same layout, with each library's DOM-free files in
`libs/<lib>/sim/core/`. It builds `common-simcore.js` and `common-sim.js`, and `pxt buildtarget`
copies both into the target's `built/`.

To run the browser simulator, load `pxtsim.js` and the target's `sim.js`. To run without a DOM,
load `pxtsimcore.js` and `simcore.js`. Never load both pairs, since `pxtsim.js` already contains
core.

## Porting a target

pxt-microbit was the first target to ship a DOM-free bundle. Its `sim/README.md` describes the
result, and its `sim/core/` folder is a full example. These are the steps it took, in order.

1. Partition the code. State, shims and runtime calls go to `sim/core/`. Anything that uses
   `document`, `window`, a canvas, an SVG or an audio context goes to `sim/visuals/`. When one
   member does both, keep the state and the decision in core and move the drawing to the view.
2. Split the board. A state class extends `CoreBoard`, and a view class implements
   `RuntimeBoardView`. A small `boardaccess.ts` declares the board class that the shims name,
   along with `board()` and `boardView()`.
3. Set the entry points. The view bundle sets `pxsim.initCurrentRuntime`, and a `headless.ts` in
   core sets `pxsim.initHeadlessRuntime`. Each is assigned only if it is still unset.
4. Where the old board redrew after a state change, the state now calls
   `runtime.queueDisplayUpdate()` and the view redraws in `updateView`.
5. Replace every direct use of the clock and timers left in core with `pxsim.host`. Core reads time
   through `host.clock()` and schedules work through `host.timers()`, which has the same shape as
   the globals it replaces. Headless runs install a virtual host that replaces both; a global call
   left in core bypasses it and breaks determinism.
6. A shim that needs the DOM, such as audio recording, calls an interface in core whose default
   reports the feature as unsupported. The view bundle installs the DOM version when it loads.
7. Add `sim/tsconfig.core.json` and change `sim/tsconfig.json` as described under "Target core
   bundles". Both configs also include files from pxt-common-packages: the core config includes
   the state files the target uses from `libs/<lib>/sim/core/`, and the view config includes the
   matching view files from `libs/<lib>/sim/`. pxt-microbit's two configs are the example.
8. Add a `/// <reference path>` wherever a file extends or calls another file as the bundle
   loads. In pxt-microbit, `headless.ts` references `boardaccess.ts` for this reason.
9. Every shim the simulator defines must be in `simcore.js`, or a headless run fails at that
   call. List them before the split and check each against the core bundle's `.d.ts` after.
10. Build with `pxt buildtarget`, exercise every input of the browser simulator by hand, and add
    `pxt simtest` programs under `tests/sim/` to the target's CI.

## Running programs headless

`pxt simtest` runs test programs in Node with no browser. It compiles each test on top of a base
project and runs it in a `vm` context with no DOM globals, using `runHeadlessAsync` in
`cli/simtest.ts`. A test is an ordinary program with its expected serial output in comments,
like this one.

```ts
// @serial: hello
// @serial: done
console.log("hello")
pause(1000)
console.log("done")
```

A test passes when it compiles, runs without an error and finishes before the timeout. If it has
`// @serial:` lines, it must also write exactly those lines, in order.

pxt-microbit's CI runs `pxt simtest --base libs/blocksprj tests/sim` in the target directory. Each
test replaces the one `.ts` file in the `--base` project, which defaults to the current directory.
The run uses the DOM-free pair when the target has built `simcore.js`, and `--core` requires it.

Each run installs a virtual host and the silent audio host, so the `pause` above takes no real
time. The program runs until its top-level code finishes and then for 300 ms more of virtual time
(`--settle`). The run never waits for the program to go idle, so a `forever` loop still passes.
`--timeout` is in real time and defaults to 5 seconds.

The test harness designed on top of `simtest` is described in the documents beside this file.
Start with `headless-harness-overview.md`. `headless-harness.md` is the full design, and its Status
section says which parts exist. `headless-harness-plan.md` is the order they land in.
`snapshot-and-restore-proposal.md` is a proposal for saving and restoring a running program.
