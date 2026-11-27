/// <reference path="../../built/pxtlib.d.ts" />

import * as Blockly from "blockly";
import { FieldDropdown } from "./field_dropdown";
import { FieldCustom, FieldCustomOptions } from "./field_utils";

export class FieldCoreSelector extends FieldDropdown implements FieldCustom {
    public isFieldCustom_ = true;

    constructor(text: string, options: FieldCustomOptions, opt_validator?: Blockly.FieldValidator) {
        super(createCoreMenuGenerator(), opt_validator);
        if (text != null && text !== "") {
            this.setValue(String(text));
        }
    }

    protected override doClassValidation_(newValue?: any): string | null {
        if (newValue == null) {
            return null;
        }
        const n = parseInt(String(newValue), 10);
        if (isNaN(n) || n < 1) {
            return null;
        }
        // Ensure dynamic options include this value (e.g. when loading a project
        // created on a higher-core target)
        this.getOptions(false);
        return String(n);
    }
}

function createCoreMenuGenerator(): () => Blockly.MenuOption[] {
    return function (this: FieldCoreSelector): Blockly.MenuOption[] {
        const numCores = Math.max(2, pxt.appTarget?.runtime?.numCores || 1);
        const options: Blockly.MenuOption[] = [];
        for (let i = 1; i < numCores; i++) {
            options.push([pxt.Util.lf("core {0}", i), String(i)]);
        }
        const currentVal = this.getValue ? this.getValue() : null;
        if (currentVal && !options.some(opt => opt[1] === String(currentVal))) {
            const n = parseInt(String(currentVal), 10);
            if (!isNaN(n) && n >= 1) {
                options.push([pxt.Util.lf("core {0}", n), String(n)]);
            }
        }
        return options;
    };
}
