/// <reference path="../../localtypings/pxtarget.d.ts" />

const DFU_DETACH = 0x00;
const DFU_DNLOAD = 0x01;
const DFU_UPLOAD = 0x02;
const DFU_GETSTATUS = 0x03;
const DFU_CLRSTATUS = 0x04;
const DFU_GETSTATE = 0x05;
const DFU_ABORT = 0x06;

const DFU_STATE_APP_IDLE = 0;
const DFU_STATE_DFU_IDLE = 2;
const DFU_STATE_DFU_DNLOAD_IDLE = 5;
const DFU_STATE_DFU_MANIFEST_SYNC = 6;
const DFU_STATE_DFU_ERROR = 10;

const DFU_INTERFACE_CLASS = 0xFE;
const DFU_INTERFACE_SUBCLASS = 0x01;

function parseIntelHexToBin(hexStr: string, baseAddr: number): Uint8Array {
    const lines = hexStr.split(/\r?\n/);
    let upperAddr = 0;
    let maxOffset = 0;
    const segments: { offset: number; bytes: number[] }[] = [];

    for (const raw of lines) {
        const line = raw.trim();
        if (!line.startsWith(":") || line.length < 11) continue;
        const len = parseInt(line.substr(1, 2), 16);
        const addr = parseInt(line.substr(3, 4), 16);
        const type = parseInt(line.substr(7, 2), 16);

        if (type === 0x00) {
            const fullAddr = upperAddr + addr;
            if (fullAddr >= baseAddr) {
                const offset = fullAddr - baseAddr;
                const bytes: number[] = [];
                for (let i = 0; i < len; i++) {
                    bytes.push(parseInt(line.substr(9 + i * 2, 2), 16));
                }
                segments.push({ offset, bytes });
                if (offset + len > maxOffset) maxOffset = offset + len;
            }
        } else if (type === 0x01) {
            break;
        } else if (type === 0x02) {
            upperAddr = parseInt(line.substr(9, 4), 16) << 4;
        } else if (type === 0x04) {
            upperAddr = parseInt(line.substr(9, 4), 16) << 16;
        }
    }

    const out = new Uint8Array(maxOffset);
    out.fill(0xFF);
    for (const seg of segments) {
        for (let i = 0; i < seg.bytes.length; i++) {
            out[seg.offset + i] = seg.bytes[i];
        }
    }
    return out;
}

export class WebUSBDFUPacketIO implements pxt.packetio.PacketIO {
    onDeviceConnectionChanged = (connect: boolean) => { };
    onConnectionChanged = () => { };
    onSerial = (buf: Uint8Array, isStderr: boolean) => { };
    onData = (buf: Uint8Array) => { };
    onEvent = (buf: Uint8Array) => { };
    onError = (e: Error) => { };

    dev: any;
    ifaceNumber = 0;
    transferSize = 64;
    private connected = false;
    private connecting = false;

    error(msg: string): any {
        this.onError(new Error(msg));
    }

    isConnected(): boolean {
        return this.connected;
    }

    isConnecting(): boolean {
        return this.connecting;
    }

    async disposeAsync(): Promise<void> {
        await this.disconnectAsync();
    }

    async disconnectAsync(): Promise<void> {
        if (this.dev && this.dev.opened) {
            try {
                await this.dev.releaseInterface(this.ifaceNumber);
                await this.dev.close();
            } catch {
                // ignore close errors
            }
        }
        this.connected = false;
        this.onConnectionChanged();
    }

    async reconnectAsync(): Promise<void> {
        const nav = navigator as any;
        if (!nav?.usb) {
            throw new Error("WebUSB is not supported in this browser");
        }
        this.connecting = true;
        this.onConnectionChanged();
        try {
            const compile = pxt.appTarget?.compile || ({} as pxtc.CompileTarget);
            const existing: any[] = await nav.usb.getDevices();
            const dev = existing.find((d: any) => !compile.dfuVendorId || d.vendorId === compile.dfuVendorId);
            if (!dev) {
                const err: any = new Error("No DFU device found");
                err.type = "devicenotfound";
                throw err;
            }
            this.dev = dev;
            if (!dev.opened) {
                await dev.open();
            }
            if (!dev.configuration) {
                await dev.selectConfiguration(1);
            }
            const iface = dev.configuration?.interfaces.find((i: any) =>
                i.alternates.some((a: any) => a.interfaceClass === DFU_INTERFACE_CLASS && a.interfaceSubclass === DFU_INTERFACE_SUBCLASS)
            ) || dev.configuration?.interfaces[0];
            if (!iface) {
                throw new Error("No DFU interface found on USB device");
            }
            this.ifaceNumber = iface.interfaceNumber;
            await dev.claimInterface(this.ifaceNumber);
            this.connected = true;
            this.onDeviceConnectionChanged(true);
        } finally {
            this.connecting = false;
            this.onConnectionChanged();
        }
    }

    async sendPacketAsync(pkt: Uint8Array): Promise<void> {
        // Not used in DFU mode
    }

    async sendSerialAsync(buf: Uint8Array, useStdErr: boolean): Promise<void> {
        // Not used in DFU mode
    }

    async dfuControlOut(request: number, value: number, data?: BufferSource): Promise<void> {
        if (!this.dev) throw new Error("DFU device not connected");
        const res = await this.dev.controlTransferOut({
            requestType: "class",
            recipient: "interface",
            request,
            value,
            index: this.ifaceNumber,
        }, data);
        if (res.status !== "ok") {
            throw new Error(`DFU controlTransferOut failed: ${res.status}`);
        }
    }

    async dfuGetStatus(): Promise<{ status: number; pollTimeout: number; state: number }> {
        if (!this.dev) throw new Error("DFU device not connected");
        const res = await this.dev.controlTransferIn({
            requestType: "class",
            recipient: "interface",
            request: DFU_GETSTATUS,
            value: 0,
            index: this.ifaceNumber,
        }, 6);
        if (res.status !== "ok" || !res.data || res.data.byteLength < 6) {
            throw new Error(`DFU_GETSTATUS failed: ${res.status}`);
        }
        const status = res.data.getUint8(0);
        const pollTimeout = res.data.getUint8(1) | (res.data.getUint8(2) << 8) | (res.data.getUint8(3) << 16);
        const state = res.data.getUint8(4);
        return { status, pollTimeout, state };
    }
}

export class DFUPacketIOWrapper implements pxt.packetio.PacketIOWrapper {
    icon = "usb";
    familyID = 0;
    onSerial: (buf: Uint8Array, isStderr: boolean) => void = () => { };
    onCustomEvent: (type: string, payload: Uint8Array) => void = () => { };

    constructor(public readonly io: pxt.packetio.PacketIO) { }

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
        // Not used
    }

    async reflashAsync(
        resp: pxtc.CompileResult,
        progressCallback?: (percentageComplete: number) => void
    ): Promise<void> {
        const dfuIO = this.io as unknown as WebUSBDFUPacketIO;
        if (!dfuIO.isConnected()) {
            await dfuIO.reconnectAsync();
        }

        const hexStr = resp.outfiles[pxtc.BINARY_HEX];
        if (!hexStr) {
            throw new Error(`Missing ${pxtc.BINARY_HEX} in compile output`);
        }

        const baseAddr = pxt.appTarget?.compile?.dfuBaseAddr ?? 0x4000;
        const bin = parseIntelHexToBin(hexStr, baseAddr);
        if (bin.length === 0) {
            throw new Error("Compiled firmware binary is empty");
        }

        // Clear any prior error state
        let st = await dfuIO.dfuGetStatus();
        if (st.state === DFU_STATE_DFU_ERROR) {
            await dfuIO.dfuControlOut(DFU_CLRSTATUS, 0);
            st = await dfuIO.dfuGetStatus();
        }
        if (st.state === DFU_STATE_APP_IDLE) {
            await dfuIO.dfuControlOut(DFU_DETACH, 1000);
            await pxt.U.delay(1000);
        }

        const xferSize = dfuIO.transferSize || 64;
        let blockNum = 0;
        for (let offset = 0; offset < bin.length; offset += xferSize) {
            const chunk = bin.slice(offset, Math.min(offset + xferSize, bin.length));
            await dfuIO.dfuControlOut(DFU_DNLOAD, blockNum++, chunk);
            do {
                st = await dfuIO.dfuGetStatus();
                if (st.pollTimeout > 0) {
                    await pxt.U.delay(Math.min(st.pollTimeout, 250));
                }
            } while (st.state !== DFU_STATE_DFU_DNLOAD_IDLE && st.state !== DFU_STATE_DFU_IDLE && st.state !== DFU_STATE_DFU_ERROR);

            if (st.state === DFU_STATE_DFU_ERROR || st.status !== 0) {
                throw new Error(`DFU download error (status=${st.status}, state=${st.state})`);
            }
            progressCallback?.(Math.min(99, Math.round(((offset + chunk.length) / bin.length) * 100)));
        }

        // Zero-length DFU_DNLOAD triggers manifestation & reset
        await dfuIO.dfuControlOut(DFU_DNLOAD, blockNum, new Uint8Array(0));
        st = await dfuIO.dfuGetStatus();
        if (st.state === DFU_STATE_DFU_MANIFEST_SYNC && st.pollTimeout > 0) {
            await pxt.U.delay(Math.min(st.pollTimeout, 500));
        }
        progressCallback?.(100);
        await dfuIO.disconnectAsync().catch(() => { });
    }
}

export async function pairAsync(): Promise<boolean> {
    const nav = navigator as any;
    if (!nav?.usb) {
        return false;
    }
    const compile = pxt.appTarget?.compile || ({} as pxtc.CompileTarget);
    const filters: any[] = [];
    if (compile.dfuVendorId) {
        const f: any = { vendorId: compile.dfuVendorId };
        if (compile.dfuProductId) f.productId = compile.dfuProductId;
        filters.push(f);
    } else {
        filters.push({ classCode: DFU_INTERFACE_CLASS, subclassCode: DFU_INTERFACE_SUBCLASS });
    }
    const dev = await nav.usb.requestDevice({ filters });
    return !!dev;
}

export function mkWebUSBDFUPacketIOAsync(): Promise<pxt.packetio.PacketIO> {
    return Promise.resolve(new WebUSBDFUPacketIO());
}

export function mkDFUPacketIOWrapper(io: pxt.packetio.PacketIO): pxt.packetio.PacketIOWrapper {
    return new DFUPacketIOWrapper(io);
}
