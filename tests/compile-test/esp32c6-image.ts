/// <reference path="../../built/pxtcompiler.d.ts"/>

import "mocha";
import * as chai from "chai";
import * as util from "../common/testUtils";

before(() => {
    if (typeof pxt === "undefined") {
        require("../../../built/pxt.js");
    }
    if (!pxt.appTarget)
        pxt.setAppTarget(util.testAppTarget);
});

function buildSyntheticEsp32C6Image(): Uint8Array {
    const header = new Uint8Array(24);
    header[0] = 0xE9; // ESP image magic
    header[1] = 3;    // 3 segments: IRAM, IROM, DROM
    pxt.HF2.write32(header, 4, 0x40800000); // entrypoint
    pxt.HF2.write16(header, 12, 13);        // chip_id = 13 (esp32-c6)

    // Segment 1: IRAM (non-mapped)
    const iramAddr = 0x40800000;
    const iramData = new Uint8Array(64);

    // Segment 2: IROM (.flash.text) at 0x42000020 (mapped, NOT DROM)
    const iromAddr = 0x42000020;
    const iromData = new Uint8Array(128);
    pxt.HF2.write32(iromData, 0, 0x00000013); // RISC-V nop

    // Segment 3: DROM (.flash.appdesc + .flash.rodata) at 0x42010020 (mapped + DROM)
    const dromAddr = 0x42010020;
    const dromData = new Uint8Array(96);
    pxt.HF2.write32(dromData, 0, 0xABCD5432); // esp_app_desc_t magic

    const segs = [
        { addr: iramAddr, data: iramData },
        { addr: iromAddr, data: iromData },
        { addr: dromAddr, data: dromData },
    ];

    const parts: Uint8Array[] = [header];
    for (const s of segs) {
        const sh = new Uint8Array(8);
        pxt.HF2.write32(sh, 0, s.addr);
        pxt.HF2.write32(sh, 4, s.data.length);
        parts.push(sh, s.data);
    }

    const body = pxt.U.uint8ArrayConcat(parts);
    const paddedLen = (body.length + 16) & ~15;
    const out = new Uint8Array(paddedLen);
    out.set(body);
    return out;
}

describe("esp32-c6 image support", () => {
    it("parses unified-MMU IROM and DROM segments without ambiguity", () => {
        const buf = buildSyntheticEsp32C6Image();
        const img = pxt.esp.parseBuffer(buf);

        chai.assert.equal(img.chipName, "esp32-c6");
        chai.assert.equal(img.segments.length, 3);

        const droms = img.segments.filter(s => s.isDROM);
        chai.assert.equal(droms.length, 1, "expected exactly 1 DROM segment");
        chai.assert.equal(droms[0].addr, 0x42010020);

        const mapped = img.segments.filter(s => s.isMapped);
        chai.assert.equal(mapped.length, 2, "expected both IROM and DROM to be marked isMapped");
    });

    it("pads and re-signs ESP32-C6 images with valid 64KB MMU alignment", () => {
        const buf = buildSyntheticEsp32C6Image();
        const img = pxt.esp.parseBuffer(buf);
        const drom = img.segments.find(s => s.isDROM);
        chai.assert.isDefined(drom);

        // Simulate appending PXT64 VM bytecode to DROM
        const vmBytes = new Uint8Array(512);
        vmBytes.fill(0x5A);
        drom.data = pxt.U.uint8ArrayConcat([drom.data, vmBytes]);

        const out = pxt.esp.toBuffer(img, true);
        chai.assert.equal(out[0], 0xE9);
        chai.assert.equal(out[23], 1, "expected SHA-256 digest flag");

        // Re-parse the patched image and verify all mapped segments remain MMU-aligned
        const reparsed = pxt.esp.parseBuffer(out.slice(0, out.length - 32));
        chai.assert.equal(reparsed.chipName, "esp32-c6");
        chai.assert.equal(reparsed.segments.filter(s => s.isDROM).length, 1);

        let foff = 24;
        const numseg = out[1];
        for (let i = 0; i < numseg; i++) {
            const segAddr = pxt.HF2.read32(out, foff);
            const segLen = pxt.HF2.read32(out, foff + 4);
            if (segAddr >= 0x42000000 && segAddr < 0x43000000) {
                chai.assert.equal((foff + 8) & 0xFFFF, segAddr & 0xFFFF, "mapped segment must be 64KB MMU aligned");
            }
            foff += 8 + segLen;
        }
    });

    it("includes partitions.csv and idf_component.yml in dockerespidf extension info", () => {
        const target = pxt.U.clone(pxt.appTarget);
        target.compileService = {
            buildEngine: "dockerespidf",
            gittag: "v1.0.0",
            serviceId: "espidfc6"
        };
        const files: pxt.Map<string> = {
            "pxt.json": JSON.stringify({
                name: "test-c6",
                dependencies: { "core": "*" },
                files: ["main.ts"]
            }),
            "main.ts": "",
            "pxt_modules/core/pxt.json": JSON.stringify({
                name: "core",
                dependencies: {},
                files: ["Makefile", "sdkconfig.defaults", "CMakeLists.txt", "partitions.csv", "idf_component.yml"]
            }),
            "pxt_modules/core/Makefile": "all:\n",
            "pxt_modules/core/sdkconfig.defaults": "CONFIG_IDF_TARGET=\"esp32c6\"\n",
            "pxt_modules/core/CMakeLists.txt": "project(pxtapp)\n",
            "pxt_modules/core/partitions.csv": "nvs,data,nvs,0x9000,0x6000,\n",
            "pxt_modules/core/idf_component.yml": "dependencies:\n  espressif/mdns: \"^1.3.0\"\n"
        };
        const ext = pxt.cpp.getExtensionInfo(files, target, "", {
            cache: {},
            logger: { debug: () => { }, log: () => { } },
            perf: { measureStart: () => { }, measureEnd: () => { } }
        });

        chai.assert.equal(ext.generatedFiles["/partitions.csv"], "nvs,data,nvs,0x9000,0x6000,\n");
        chai.assert.equal(ext.generatedFiles["/main/idf_component.yml"], "dependencies:\n  espressif/mdns: \"^1.3.0\"\n");
    });

    it("outputs binary.bin (non-text) for esp32c6 compile target", () => {
        const trg: pxtc.CompileTarget = {
            isNative: true,
            hasHex: true,
            nativeType: pxtc.NATIVE_TYPE_VM,
            useESP: true,
            useUF2: false,
            webSerial: true,
            espChip: "esp32c6",
            switches: {}
        };
        chai.assert.equal(pxt.outputName(trg), pxtc.BINARY_ESP);
        chai.assert.equal(pxt.isOutputText(trg), false);
    });

    it("emits and patches a full ESP32-C6 VM binary with bootloader and partition table", () => {
        // Build a synthetic ESP32-C6 image containing PXT_EXPORTData marker inside DROM
        const header = new Uint8Array(24);
        header[0] = 0xE9;
        header[1] = 2;
        pxt.HF2.write32(header, 4, 0x40800000);
        pxt.HF2.write16(header, 12, 13); // esp32-c6

        const iromData = new Uint8Array(64);
        pxt.HF2.write32(iromData, 0, 0x00000013);

        const vmPtrs = [
            "&pxt::buffer_vt",
            "&pxt::number_vt",
            "&pxt::RefAction_vtable",
            "&pxt::string_inline_ascii_vt",
            "&pxt::string_skiplist16_packed_vt",
            "&pxt::string_inline_utf8_vt",
            "pxt::RefRecord_destroy",
            "pxt::RefRecord_print",
            "pxt::RefRecord_scan",
            "pxt::RefRecord_gcsize"
        ];

        // DROM: esp_app_desc_t magic (0xABCD5432) at 0x00, PXT_EXPORTData marker at 0x20
        const dromData = new Uint8Array(128);
        pxt.HF2.write32(dromData, 0, 0xABCD5432);
        const marker = pxt.U.fromHex("0108010842424242010801083ed8e98d");
        dromData.set(marker, 0x20);
        pxt.HF2.write32(dromData, 0x30, 0x42300000); // topFlashAddr
        for (let i = 0; i < vmPtrs.length; i++) {
            pxt.HF2.write32(dromData, 0x34 + i * 4, 0x42010080 + i * 4);
        }

        const segs = [
            { addr: 0x42000020, data: iromData },
            { addr: 0x42010020, data: dromData },
        ];
        const parts: Uint8Array[] = [header];
        for (const s of segs) {
            const sh = new Uint8Array(8);
            pxt.HF2.write32(sh, 0, s.addr);
            pxt.HF2.write32(sh, 4, s.data.length);
            parts.push(sh, s.data);
        }
        const raw = pxt.U.uint8ArrayConcat(parts);
        const aligned = new Uint8Array((raw.length + 16) & ~15);
        aligned.set(raw);
        const b64 = Buffer.from(aligned).toString("base64");

        const target: pxtc.CompileTarget = {
            isNative: true,
            hasHex: true,
            nativeType: pxtc.NATIVE_TYPE_VM,
            useESP: true,
            useUF2: false,
            webSerial: true,
            espChip: "esp32c6",
            flashCodeAlign: 256,
            stackAlign: 2,
            switches: {}
        };

        const hexinfo: pxtc.HexInfo = {
            hex: [b64],
            bootloaderHex: [Buffer.from([0xE9, 0x01, 0x02, 0x03]).toString("base64")],
            partitionTableHex: [Buffer.from([0xAA, 0x50, 0x01, 0x02]).toString("base64")]
        };

        const extInfo = pxtc.emptyExtInfo({ buildEngine: "dockerespidf", gittag: "v1", serviceId: "espidfc6" });
        extInfo.hexinfo = hexinfo;
        extInfo.vmPointers = vmPtrs;

        const savedTarget = pxt.appTarget;
        try {
            const tmpTarget = pxt.U.clone(savedTarget);
            tmpTarget.compile = target;
            pxt.setAppTarget(tmpTarget);

            const compileOpts: pxtc.CompileOptions = {
                fileSystem: {
                    "no-default-lib.d.ts": "",
                    "pxt-core.d.ts": "interface Object {} interface Function {} interface Array<T> {} interface String {} interface Boolean {} interface Number {} interface IArguments {} interface RegExp {}\n",
                    "main.ts": "let x = 40 + 2;\n"
                },
                sourceFiles: ["no-default-lib.d.ts", "pxt-core.d.ts", "main.ts"],
                target,
                extinfo: extInfo,
                ast: true,
                generatedFiles: []
            };
            const res = pxtc.compile(compileOpts);
            chai.assert.isTrue(res.success, JSON.stringify(res.diagnostics));
            chai.assert.isDefined(res.outfiles[pxtc.BINARY_ESP], "expected binary.bin");
            chai.assert.isDefined(res.outfiles["bootloader.bin"], "expected bootloader.bin");
            chai.assert.isDefined(res.outfiles["partition-table.bin"], "expected partition-table.bin");

            const outBuf = Buffer.from(res.outfiles[pxtc.BINARY_ESP], "base64");
            chai.assert.equal(outBuf[0], 0xE9);
            chai.assert.equal(pxt.HF2.read16(outBuf, 12), 13);
            const reparsed = pxt.esp.parseBuffer(outBuf.subarray(0, outBuf.length - 32));
            chai.assert.equal(reparsed.chipName, "esp32-c6");
            chai.assert.equal(reparsed.segments.filter(s => s.isDROM).length, 1);
            chai.assert.isAbove(reparsed.segments.find(s => s.isDROM).data.length, dromData.length);
        } finally {
            pxt.setAppTarget(savedTarget);
        }
    });
});

describe("webserial transport", () => {
    it("includes Espressif and Seeed XIAO ESP32-C6 USB filters", () => {
        const hasEsp = pxt.serial.filters.some(f => f.usbVendorId === 0x303A);
        const hasSeeed = pxt.serial.filters.some(f => f.usbVendorId === 0x2886 && f.usbProductId === 0x0048);
        chai.assert.isTrue(hasEsp, "expected Espressif 0x303A filter");
        chai.assert.isTrue(hasSeeed, "expected Seeed XIAO ESP32-C6 0x2886:0x0048 filter");
    });

    it("manages WebSerialPacketIO lifecycle with mocked navigator.serial", async () => {
        let writtenBytes: Uint8Array[] = [];
        let opened = false;
        let forgotten = false;

        const mockPort: any = {
            readable: null,
            writable: null,
            open: async () => {
                opened = true;
                mockPort.readable = {
                    getReader: () => ({
                        read: () => new Promise(() => { /* hold open until cancel */ }),
                        cancel: async () => { },
                        releaseLock: () => { },
                    })
                };
                mockPort.writable = {
                    getWriter: () => ({
                        write: async (chunk: Uint8Array) => { writtenBytes.push(chunk); },
                        releaseLock: () => { },
                    })
                };
            },
            close: async () => {
                opened = false;
                mockPort.readable = null;
                mockPort.writable = null;
            },
            getInfo: () => ({ usbVendorId: 0x303A, usbProductId: 0x1001 }),
            forget: async () => { forgotten = true; },
        };

        const g = global as any;
        const prevNavDesc = Object.getOwnPropertyDescriptor(g, "navigator");
        Object.defineProperty(g, "navigator", {
            configurable: true,
            value: {
                serial: {
                    getPorts: async () => [mockPort],
                    requestPort: async () => mockPort,
                    addEventListener: () => { },
                    removeEventListener: () => { },
                }
            }
        });

        try {
            const paired = await pxt.serial.pairAsync();
            chai.assert.isTrue(paired);

            const io = (await pxt.serial.mkWebSerialPacketIOAsync()) as pxt.serial.WebSerialPacketIO;
            await io.reconnectAsync();
            chai.assert.isTrue(io.isConnected());
            chai.assert.isTrue(opened);

            await io.sendSerialAsync(new Uint8Array([0x41, 0x42]), false);
            chai.assert.equal(writtenBytes.length, 1);
            chai.assert.deepEqual(Array.from(writtenBytes[0]), [0x41, 0x42]);

            const portForFlash = await io.pauseForFlashingAsync();
            chai.assert.equal(portForFlash, mockPort);
            chai.assert.isFalse(opened);

            await io.disconnectAsync();
            chai.assert.isFalse(io.isConnected());

            const didForget = await pxt.serial.forgetDeviceAsync();
            chai.assert.isTrue(didForget);
            chai.assert.isTrue(forgotten);
        } finally {
            if (prevNavDesc)
                Object.defineProperty(g, "navigator", prevNavDesc);
            else
                delete g.navigator;
        }
    });
});

describe("esp hexcache", () => {
    it("preserves bootloaderHex and partitionTableHex in cache and invalidates stale ESP entries", async () => {
        const bootB64 = Buffer.from([0xE9, 0x01, 0x02, 0x03]).toString("base64");
        const partB64 = Buffer.from([0xAA, 0x50, 0x01, 0x02]).toString("base64");
        const appB64 = Buffer.from([0xE9, 0x00, 0x00, 0x00]).toString("base64");

        const serialized = pxt.hexloader.stringifyHexInfoForCache({
            hex: [appB64],
            bootloaderHex: [bootB64],
            partitionTableHex: [partB64]
        });
        chai.assert.isDefined(serialized);
        const parsed = JSON.parse(serialized);
        chai.assert.deepEqual(parsed.bootloaderHex, [bootB64]);
        chai.assert.deepEqual(parsed.partitionTableHex, [partB64]);

        const store: pxt.Map<string> = {
            "hex-esp-stale-sha": JSON.stringify({ hex: [appB64] })
        };
        const mockHost: pxt.Host = {
            readFile: () => "",
            writeFile: () => { },
            downloadPackageAsync: async () => { },
            getHexInfoAsync: async () => null,
            cacheStoreAsync: async (id, val) => { store[id] = val; },
            cacheGetAsync: async (id) => store[id] ?? null,
        };

        const savedTarget = pxt.appTarget;
        const savedWebConfig = pxt.webConfig;
        const savedRequestAsync = pxt.Util.requestAsync;
        try {
            const tmpTarget = pxt.U.clone(savedTarget);
            tmpTarget.compile = {
                ...(tmpTarget.compile || { isNative: true, hasHex: true, switches: {} }),
                useESP: true
            };
            pxt.setAppTarget(tmpTarget);
            pxt.webConfig = { ...(savedWebConfig || {}), isStatic: true, cdnUrl: "https://example.invalid/" } as any;
            pxt.Util.requestAsync = async (opts: pxt.Util.HttpRequestOptions) => {
                if (opts.url.endsWith("/hexcache/esp-stale-sha.json")) {
                    return {
                        statusCode: 200,
                        headers: {},
                        json: {
                            hex: [appB64],
                            bootloaderHex: [bootB64],
                            partitionTableHex: [partB64]
                        }
                    } as any;
                }
                throw new Error("Unexpected URL: " + opts.url);
            };

            const extInfo = pxtc.emptyExtInfo({ buildEngine: "dockerespidf", gittag: "v1", serviceId: "espidfc6" });
            extInfo.sha = "esp-stale-sha";

            const res = await pxt.hexloader.getHexInfoAsync(mockHost, extInfo);
            chai.assert.isNotNull(res);
            chai.assert.deepEqual(res.bootloaderHex, [bootB64]);
            chai.assert.deepEqual(res.partitionTableHex, [partB64]);
        } finally {
            pxt.Util.requestAsync = savedRequestAsync;
            pxt.webConfig = savedWebConfig;
            pxt.setAppTarget(savedTarget);
        }
    });
});
