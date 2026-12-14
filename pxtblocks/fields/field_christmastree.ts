/// <reference path="../../built/pxtlib.d.ts" />
/// <reference path="../../built/pxtsim.d.ts" />

import * as Blockly from "blockly";
import { FieldBase } from "./field_base";
import { clearDropDownDiv, FieldCustomOptions } from "./field_utils";

const NUM_PIXELS = 60;
const X_MAX = 38.862;
const Y_MAX = 68.551;

// Exact physical LED coordinates (mm) matching christmas-tree.ts / sim/visuals/christmastree.ts
const PIXEL_X = [
    38.862, 37.076, 35.100, 32.956, 30.667, 28.257, 25.754, 23.184, 20.577, 17.960, 15.362, 12.812, 10.337, 7.965, 5.722, 3.631, 1.717, 0.000,
    36.328, 33.885, 31.357, 28.773, 26.159, 23.546, 20.961, 18.434, 15.991, 13.660, 11.465, 9.432, 7.582, 5.936,
    36.468, 33.855, 31.243, 28.658, 26.131, 23.688, 21.357, 19.163, 17.130, 15.280, 13.634, 12.209, 11.022,
    19.869, 21.903, 23.754, 25.401, 27.009,
    18.349, 17.189, 14.681, 16.589, 21.247, 21.207, 27.692, 25.796, 23.828, 25.013
];

const PIXEL_Y = [
    8.912, 6.998, 5.281, 3.781, 2.512, 1.491, 0.726, 0.227, 0.000, 0.046, 0.365, 0.955, 1.807, 2.914, 4.262, 5.838, 7.623, 9.599,
    14.954, 14.017, 13.340, 12.932, 12.796, 12.934, 13.344, 14.022, 14.961, 16.149, 17.576, 19.223, 21.074, 23.109,
    25.383, 25.247, 25.385, 25.795, 26.473, 27.412, 28.601, 30.027, 31.674, 33.525, 35.559, 37.754, 40.087,
    39.313, 40.961, 42.812, 44.846, 46.640,
    58.095, 56.466, 63.964, 63.365, 66.711, 68.551, 64.094, 63.456, 57.956, 56.345
];

const PALETTE_COLORS = [
    "#000000", // Off
    "#ff0000", // Red
    "#ffd9a0", // Warm White
    "#ffb300", // Gold
    "#22c55e", // Green
    "#06b6d4", // Cyan
    "#3b82f6", // Blue
    "#a855f7", // Purple
    "#ec4899", // Magenta
    "#ffffff", // White
];

const PREVIEW_WIDTH = 48;
const PREVIEW_HEIGHT = 74;
const PREVIEW_PAD = 5;

const EDITOR_WIDTH = 240;
const EDITOR_HEIGHT = 340;
const EDITOR_PAD = 18;

export class FieldChristmasTree extends FieldBase<FieldCustomOptions> {
    private colors: string[] = [];
    private activeColor: string = "#ff0000";
    private previewLeds: SVGCircleElement[] = [];
    private editorLeds: SVGCircleElement[] = [];
    private statusLabel: HTMLDivElement | null = null;
    private isPainting = false;
    private paintColor = "#ff0000";
    private pointerUpBind: Blockly.browserEvents.Data | null = null;
    private pointerMoveBind: Blockly.browserEvents.Data | null = null;

    constructor(text: string, params: FieldCustomOptions, validator?: Blockly.FieldValidator) {
        super(text, params, validator);
        this.colors = this.parseColors(text);
        this.valueText = this.formatTypeScriptValue(this.colors);
        this.size_ = new Blockly.utils.Size(PREVIEW_WIDTH, PREVIEW_HEIGHT);
    }

    protected onInit(): void {
        this.size_ = new Blockly.utils.Size(PREVIEW_WIDTH, PREVIEW_HEIGHT);
        this.colors = this.parseColors(this.valueText);
        this.buildPreview();
        this.redrawPreview();

        if (this.fieldGroup_) {
            this.fieldGroup_.ariaHasPopup = "dialog";
            this.fieldGroup_.ariaExpanded = "false";
            this.fieldGroup_.setAttribute("role", "button");
            this.fieldGroup_.ariaLabel = lf("Christmas Tree LEDs");
        }
    }

    protected onDispose(): void {
        this.unbindEditorEvents();
        this.previewLeds = [];
        this.editorLeds = [];
    }

    protected onValueChanged(newValue: string): string {
        this.colors = this.parseColors(newValue);
        const formatted = this.formatTypeScriptValue(this.colors);
        this.redrawPreview();
        return formatted;
    }

    override getDisplayText_(): string {
        return "";
    }

    override getFieldDescription(): string {
        const litCount = this.colors.filter(c => c !== "#000000").length;
        return lf("Christmas Tree ({0}/60 LEDs)", litCount);
    }

    override updateSize_(): void {
        this.size_ = new Blockly.utils.Size(PREVIEW_WIDTH, PREVIEW_HEIGHT);
    }

    override render_(): void {
        this.updateSize_();
        this.redrawPreview();
    }

    private parseColors(raw: string): string[] {
        const out: string[] = [];
        let cleaned = (raw || "").trim();
        if ((cleaned.startsWith('"') && cleaned.endsWith('"')) ||
            (cleaned.startsWith("'") && cleaned.endsWith("'"))) {
            cleaned = cleaned.slice(1, -1);
        }
        cleaned = cleaned.replace(/[^0-9a-fA-F]/g, "").toLowerCase();
        for (let i = 0; i < NUM_PIXELS; i++) {
            const chunk = cleaned.slice(i * 6, i * 6 + 6);
            if (chunk.length === 6) {
                out.push("#" + chunk);
            } else {
                out.push("#000000");
            }
        }
        return out;
    }

    private formatTypeScriptValue(colors: string[]): string {
        let hex = "";
        for (let i = 0; i < NUM_PIXELS; i++) {
            const c = colors[i] || "#000000";
            hex += c.startsWith("#") ? c.slice(1, 7).toLowerCase() : "000000";
        }
        return `"${hex}"`;
    }

    private mapCoord(x: number, y: number, width: number, height: number, pad: number): [number, number] {
        const innerW = width - pad * 2;
        const innerH = height - pad * 2;
        const scale = Math.min(innerW / X_MAX, innerH / Y_MAX);
        const offsetX = (width - X_MAX * scale) / 2;
        const offsetY = (height - Y_MAX * scale) / 2;
        return [
            offsetX + x * scale,
            offsetY + (Y_MAX - y) * scale
        ];
    }

    private buildPreview(): void {
        if (!this.fieldGroup_) return;
        while (this.fieldGroup_.firstChild) {
            this.fieldGroup_.removeChild(this.fieldGroup_.firstChild);
        }
        this.previewLeds = [];

        const svgEl = pxsim.svg.parseString(
            `<svg xmlns="http://www.w3.org/2000/svg" width="${PREVIEW_WIDTH}" height="${PREVIEW_HEIGHT}" viewBox="0 0 ${PREVIEW_WIDTH} ${PREVIEW_HEIGHT}"></svg>`
        ) as SVGSVGElement;

        pxsim.svg.child(svgEl, "rect", {
            x: 0.5,
            y: 0.5,
            width: PREVIEW_WIDTH - 1,
            height: PREVIEW_HEIGHT - 1,
            rx: 6,
            fill: "#0d2818",
            stroke: "#2e7d32",
            "stroke-width": 1
        });

        for (let i = 0; i < NUM_PIXELS; i++) {
            const [cx, cy] = this.mapCoord(PIXEL_X[i], PIXEL_Y[i], PREVIEW_WIDTH, PREVIEW_HEIGHT, PREVIEW_PAD);
            const dot = pxsim.svg.child(svgEl, "circle", {
                cx: cx.toFixed(2),
                cy: cy.toFixed(2),
                r: 1.85,
                fill: "#234230",
                stroke: "#133320",
                "stroke-width": 0.4
            }) as SVGCircleElement;
            this.previewLeds.push(dot);
        }

        this.fieldGroup_.appendChild(svgEl);
    }

    private redrawPreview(): void {
        for (let i = 0; i < this.previewLeds.length; i++) {
            const c = this.colors[i] || "#000000";
            const dot = this.previewLeds[i];
            if (c === "#000000") {
                dot.setAttribute("fill", "#234230");
                dot.setAttribute("stroke", "#133320");
            } else {
                dot.setAttribute("fill", c);
                dot.setAttribute("stroke", "#ffffff44");
            }
        }
    }

    private segmentName(index: number): string {
        if (index < 18) return "Zweig Unten";
        if (index < 32) return "Zweig Mitte";
        if (index < 45) return "Zweig Oben";
        if (index < 50) return "Stiel";
        return "Stern";
    }

    private commitColors(): void {
        const nextVal = this.formatTypeScriptValue(this.colors);
        this.setValue(nextVal);
        this.redrawPreview();
        this.redrawEditorLeds();
    }

    private redrawEditorLeds(): void {
        for (let i = 0; i < this.editorLeds.length; i++) {
            const c = this.colors[i] || "#000000";
            const dot = this.editorLeds[i];
            if (c === "#000000") {
                dot.setAttribute("fill", "#1f3b2c");
                dot.setAttribute("stroke", "#3d6b52");
            } else {
                dot.setAttribute("fill", c);
                dot.setAttribute("stroke", "#ffffff");
            }
        }
    }

    private unbindEditorEvents(): void {
        if (this.pointerUpBind) {
            Blockly.browserEvents.unbind(this.pointerUpBind);
            this.pointerUpBind = null;
        }
        if (this.pointerMoveBind) {
            Blockly.browserEvents.unbind(this.pointerMoveBind);
            this.pointerMoveBind = null;
        }
        this.isPainting = false;
    }

    protected showEditor_(): void {
        Blockly.DropDownDiv.hideWithoutAnimation();
        clearDropDownDiv();
        Blockly.DropDownDiv.setColour("#143322", "#2e7d32");

        const contentDiv = Blockly.DropDownDiv.getContentDiv() as HTMLDivElement;
        contentDiv.setAttribute("role", "dialog");
        contentDiv.ariaLabel = lf("Christmas Tree LED Editor");

        const container = document.createElement("div");
        container.style.cssText = "padding:10px;display:flex;flex-direction:column;gap:8px;user-select:none;min-width:250px;color:#e8f5e9;font-family:sans-serif;";

        // Color palette row
        const paletteBar = document.createElement("div");
        paletteBar.style.cssText = "display:flex;flex-wrap:wrap;gap:5px;align-items:center;justify-content:center;";

        const swatchButtons: HTMLButtonElement[] = [];
        const customInput = document.createElement("input");
        customInput.type = "color";
        customInput.value = this.activeColor;
        customInput.title = lf("Custom color");
        customInput.style.cssText = "width:26px;height:26px;padding:0;border:2px solid #81c784;border-radius:6px;background:transparent;cursor:pointer;";

        const updateActiveSwatchUI = () => {
            for (const btn of swatchButtons) {
                const isSel = btn.dataset.color === this.activeColor;
                btn.style.outline = isSel ? "2px solid #ffffff" : "none";
                btn.style.transform = isSel ? "scale(1.12)" : "scale(1)";
            }
            if (this.activeColor !== "#000000") {
                customInput.value = this.activeColor;
            }
        };

        for (const col of PALETTE_COLORS) {
            const sw = document.createElement("button");
            sw.type = "button";
            sw.dataset.color = col;
            sw.title = col === "#000000" ? lf("Off") : col;
            sw.style.cssText = `width:22px;height:22px;border-radius:50%;border:1px solid rgba(255,255,255,0.45);background:${col};cursor:pointer;padding:0;transition:transform 0.1s;`;
            if (col === "#000000") {
                sw.textContent = "×";
                sw.style.color = "#cbd5e1";
                sw.style.fontSize = "13px";
                sw.style.lineHeight = "20px";
            }
            sw.onclick = () => {
                this.activeColor = col;
                updateActiveSwatchUI();
            };
            swatchButtons.push(sw);
            paletteBar.appendChild(sw);
        }

        customInput.oninput = () => {
            this.activeColor = customInput.value.toLowerCase();
            updateActiveSwatchUI();
        };
        paletteBar.appendChild(customInput);
        updateActiveSwatchUI();
        container.appendChild(paletteBar);

        // Tree SVG canvas
        this.editorLeds = [];
        const svgEl = pxsim.svg.parseString(
            `<svg xmlns="http://www.w3.org/2000/svg" width="${EDITOR_WIDTH}" height="${EDITOR_HEIGHT}" viewBox="0 0 ${EDITOR_WIDTH} ${EDITOR_HEIGHT}" style="display:block;margin:0 auto;background:#0b2114;border-radius:10px;border:1px solid #2e7d32;touch-action:none;"></svg>`
        ) as SVGSVGElement;

        // Subtle tree silhouette guide
        const guidePoints = [
            [19.4, 68.5], [27.7, 56.3], [27.0, 46.6], [36.5, 25.4],
            [36.3, 14.9], [38.9, 8.9], [20.6, 0.0], [0.0, 9.6],
            [5.9, 23.1], [11.0, 40.1], [17.2, 56.5]
        ].map(([gx, gy]) => this.mapCoord(gx, gy, EDITOR_WIDTH, EDITOR_HEIGHT, EDITOR_PAD).map(v => v.toFixed(1)).join(",")).join(" ");

        pxsim.svg.child(svgEl, "polygon", {
            points: guidePoints,
            fill: "#10301e",
            stroke: "#1f5133",
            "stroke-width": 1.2
        });

        for (let i = 0; i < NUM_PIXELS; i++) {
            const [cx, cy] = this.mapCoord(PIXEL_X[i], PIXEL_Y[i], EDITOR_WIDTH, EDITOR_HEIGHT, EDITOR_PAD);
            const dot = pxsim.svg.child(svgEl, "circle", {
                cx: cx.toFixed(2),
                cy: cy.toFixed(2),
                r: 6.5,
                "data-idx": String(i),
                style: "cursor:pointer;"
            }) as SVGCircleElement;

            dot.addEventListener("pointerenter", () => {
                if (this.statusLabel) {
                    this.statusLabel.textContent = `LED ${i} · ${this.segmentName(i)}`;
                }
            });

            dot.addEventListener("pointerdown", (ev: PointerEvent) => {
                ev.preventDefault();
                ev.stopPropagation();
                this.isPainting = true;
                this.paintColor = (this.colors[i] === this.activeColor) ? "#000000" : this.activeColor;
                this.colors[i] = this.paintColor;
                this.commitColors();
            });

            this.editorLeds.push(dot);
        }

        this.redrawEditorLeds();
        container.appendChild(svgEl);

        this.pointerMoveBind = Blockly.browserEvents.bind(svgEl, "pointermove", this, (ev: PointerEvent) => {
            if (!this.isPainting) return;
            const target = document.elementFromPoint(ev.clientX, ev.clientY) as SVGElement | null;
            const idxAttr = target?.getAttribute?.("data-idx");
            if (idxAttr !== null && idxAttr !== undefined) {
                const idx = parseInt(idxAttr, 10);
                if (!isNaN(idx) && idx >= 0 && idx < NUM_PIXELS && this.colors[idx] !== this.paintColor) {
                    this.colors[idx] = this.paintColor;
                    this.commitColors();
                }
            }
        });

        this.pointerUpBind = Blockly.browserEvents.bind(window, "pointerup", this, () => {
            this.isPainting = false;
        });

        // Status label
        this.statusLabel = document.createElement("div");
        this.statusLabel.style.cssText = "text-align:center;font-size:12px;color:#a5d6a7;min-height:16px;";
        this.statusLabel.textContent = lf("Click or drag LEDs to paint");
        container.appendChild(this.statusLabel);

        // Action buttons
        const btnBar = document.createElement("div");
        btnBar.style.cssText = "display:flex;gap:6px;justify-content:space-between;";

        const mkBtn = (label: string, bg: string, onClick: () => void) => {
            const b = document.createElement("button");
            b.type = "button";
            b.textContent = label;
            b.style.cssText = `flex:1;padding:6px 8px;border-radius:6px;border:none;background:${bg};color:#fff;font-size:12px;font-weight:600;cursor:pointer;`;
            b.onclick = onClick;
            return b;
        };

        btnBar.appendChild(mkBtn(lf("Fill All"), "#2e7d32", () => {
            for (let i = 0; i < NUM_PIXELS; i++) this.colors[i] = this.activeColor;
            this.commitColors();
        }));
        btnBar.appendChild(mkBtn(lf("Clear"), "#455a64", () => {
            for (let i = 0; i < NUM_PIXELS; i++) this.colors[i] = "#000000";
            this.commitColors();
        }));
        btnBar.appendChild(mkBtn(lf("Done"), "#1565c0", () => {
            Blockly.DropDownDiv.hideIfOwner(this);
        }));
        container.appendChild(btnBar);

        contentDiv.appendChild(container);

        Blockly.DropDownDiv.showPositionedByBlock(this, this.sourceBlock_ as Blockly.BlockSvg, () => {
            this.unbindEditorEvents();
            this.editorLeds = [];
            this.statusLabel = null;
            if (this.fieldGroup_) {
                this.fieldGroup_.ariaExpanded = "false";
            }
        });

        if (this.fieldGroup_) {
            this.fieldGroup_.ariaExpanded = "true";
        }
    }
}
