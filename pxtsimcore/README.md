# The DOM-free simulator core

The simulator is two TypeScript projects that share the `pxsim` namespace. `pxtsimcore/` is the
code that runs without a browser, such as the VM, board state, sound and the host layers.
`pxtsim/` is the code that needs the DOM, such as the embed, SVG views, Web Audio and iframes.
Consumers still load one composed `built/pxtsim.js`.

## Layout

Each directory is its own TypeScript project, and a file belongs to the project whose directory
contains it. `pxtsimcore/tsconfig.json` compiles without the `dom` lib, so a core file that uses
`document` or `window` fails to build. That build is the check that core stays DOM-free.
`pxtsim/tsconfig.json` compiles the DOM files with the `dom` libs, against `pxtsimcore.d.ts`.

- `pxtsimcore/runtime.ts` has the VM, the `Runtime` class and the board base classes.
- `pxtsimcore/host.ts`, `virtualhost.ts` and `sound/audiohost.ts` are the host layers.
- `pxtsim/embed.ts` receives messages from the editor and starts each run.
- `pxtsim/domhost.ts` and `sound/audiohostdom.ts` install the browser hosts.
- `pxtsim/simdriver.ts` is the `SimulatorDriver` that the editor uses to run simulators.
- `pxtsim/visuals/` has `BoardHost`, the breadboard, the generic parts and wiring.

The gulp `pxtsim` task builds core, then the DOM project, and concatenates the two into
`built/pxtsim.js` and `built/pxtsim.d.ts`. It also copies `globals.d.ts` to
`built/pxtsimcore-globals.d.ts`, and a target's DOM-free code compiles against
`pxtsimcore.d.ts` followed by that file. All of these ship in the pxt-core package.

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
