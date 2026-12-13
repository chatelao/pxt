import type { ESPLoader as ESPLoaderType, Transport as TransportType } from "esptool-js";
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { ESPLoader, Transport } = require("esptool-js/bundle.cjs.js") as {
    ESPLoader: typeof ESPLoaderType;
    Transport: typeof TransportType;
};

function b64ToUint8Array(b64: string): Uint8Array {
    return pxt.U.stringToUint8Array(atob(b64));
}

export class ESPPacketIOWrapper implements pxt.packetio.PacketIOWrapper {
    icon = "usb";
    familyID = 0;
    onSerial: (buf: Uint8Array, isStderr: boolean) => void = () => { };
    onCustomEvent: (type: string, payload: Uint8Array) => void = () => { };

    constructor(public readonly io: pxt.packetio.PacketIO) {
        io.onSerial = (buf, isStderr) => this.onSerial?.(buf, isStderr);
    }

    isConnected(): boolean {
        return this.io.isConnected();
    }

    isConnecting(): boolean {
        return this.io.isConnecting();
    }

    async reconnectAsync(): Promise<void> {
        await this.io.reconnectAsync();
    }

    async disconnectAsync(): Promise<void> {
        await this.io.disconnectAsync();
    }

    async sendCustomEventAsync(type: string, payload: Uint8Array): Promise<void> {
        // Not used over raw serial
    }

    async reflashAsync(
        resp: pxtc.CompileResult,
        progressCallback?: (percentageComplete: number) => void
    ): Promise<void> {
        const serialIO = this.io as pxt.serial.WebSerialPacketIO;
        if (!serialIO || typeof serialIO.pauseForFlashingAsync !== "function") {
            throw new Error("Web Serial PacketIO is required for ESP flashing");
        }

        const binB64 = resp.outfiles[pxtc.BINARY_ESP];
        if (!binB64) {
            throw new Error(`Missing ${pxtc.BINARY_ESP} in compile output`);
        }

        const compile = pxt.appTarget?.compile || ({} as pxtc.CompileTarget);
        const chip = compile.espChip || "esp32c6";
        const appOffset = compile.espFlashAppOffset ?? 0x10000;
        const bootOffset = compile.espBootloaderOffset ?? (chip === "esp32c6" || chip === "esp32c3" || chip === "esp32s3" ? 0x0 : 0x1000);
        const partOffset = compile.espPartitionTableOffset ?? 0x8000;

        const fileArray: { data: Uint8Array; address: number }[] = [];
        if (resp.outfiles["bootloader.bin"]) {
            fileArray.push({
                data: b64ToUint8Array(resp.outfiles["bootloader.bin"]),
                address: bootOffset,
            });
        } else {
            pxt.log(`espflasher: warning - bootloader.bin missing from compile output (flashing app only at 0x${appOffset.toString(16)})`);
        }
        if (resp.outfiles["partition-table.bin"]) {
            fileArray.push({
                data: b64ToUint8Array(resp.outfiles["partition-table.bin"]),
                address: partOffset,
            });
        } else {
            pxt.log(`espflasher: warning - partition-table.bin missing from compile output (flashing app only at 0x${appOffset.toString(16)})`);
        }
        fileArray.push({
            data: b64ToUint8Array(binB64),
            address: appOffset,
        });

        const totalBytes = fileArray.reduce((sum, f) => sum + f.data.length, 0) || 1;
        const completedBytesPerFile = fileArray.map(() => 0);

        const port = await serialIO.pauseForFlashingAsync();
        const transport = new Transport(port as any, false);
        const espLoader = new ESPLoader({
            transport,
            baudrate: 460800,
            romBaudrate: 115200,
            terminal: {
                clean: () => { },
                writeLine: (data: string) => pxt.debug(`esptool: ${data}`),
                write: (data: string) => pxt.debug(`esptool: ${data}`),
            },
            resetConstructors: {
                hardReset: (t: any) => ({
                    reset: async () => {
                        await t.setDTR(false);
                        await t.setRTS(true);
                        await new Promise(r => setTimeout(r, 100));
                        await t.setRTS(false);
                        await new Promise(r => setTimeout(r, 50));
                    }
                })
            },
        } as any);

        try {
            await espLoader.main();
            await espLoader.writeFlash({
                fileArray,
                flashSize: "keep",
                flashMode: "keep",
                flashFreq: "keep",
                eraseAll: false,
                compress: true,
                reportProgress: (fileIndex: number, written: number, _total: number) => {
                    completedBytesPerFile[fileIndex] = written;
                    if (progressCallback) {
                        const sum = completedBytesPerFile.reduce((a, b) => a + b, 0);
                        progressCallback(Math.min(100, Math.round((sum * 100) / totalBytes)));
                    }
                },
            });
            try {
                await espLoader.after("hard_reset");
            } catch (e) {
                pxt.debug(`esptool hard_reset note: ${e}`);
            }
        } finally {
            try {
                await transport.disconnect();
            } catch { }
        }
    }
}

export function mkESPPacketIOWrapper(io: pxt.packetio.PacketIO): pxt.packetio.PacketIOWrapper {
    return new ESPPacketIOWrapper(io);
}
