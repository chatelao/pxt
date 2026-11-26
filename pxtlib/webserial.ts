// Minimal Web Serial API declarations (matching pxtlib/webusb.ts pattern)
interface Navigator {
    readonly serial?: {
        getPorts(): Promise<pxt.serial.SerialPort[]>;
        requestPort(options?: pxt.serial.SerialPortRequestOptions): Promise<pxt.serial.SerialPort>;
        addEventListener(
            type: "connect" | "disconnect",
            listener: (ev: pxt.serial.SerialConnectionEvent) => any,
            useCapture?: boolean,
        ): void;
        removeEventListener(
            type: "connect" | "disconnect",
            callback: (ev: pxt.serial.SerialConnectionEvent) => any,
            useCapture?: boolean,
        ): void;
    };
}

namespace pxt.serial {
    export interface SerialPortFilter {
        usbVendorId?: number;
        usbProductId?: number;
    }

    export interface SerialPortRequestOptions {
        filters?: SerialPortFilter[];
    }

    export interface SerialOptions {
        baudRate: number;
        dataBits?: 7 | 8;
        stopBits?: 1 | 2;
        parity?: "none" | "even" | "odd";
        bufferSize?: number;
        flowControl?: "none" | "hardware";
    }

    export interface SerialPortInfo {
        usbVendorId?: number;
        usbProductId?: number;
    }

    export interface SerialPort {
        readonly readable: ReadableStream<Uint8Array> | null;
        readonly writable: WritableStream<Uint8Array> | null;
        open(options: SerialOptions): Promise<void>;
        close(): Promise<void>;
        getInfo(): SerialPortInfo;
        setSignals?(signals: { dataTerminalReady?: boolean; requestToSend?: boolean; break?: boolean }): Promise<void>;
        forget?(): Promise<void>;
    }

    export interface SerialConnectionEvent extends Event {
        readonly port?: SerialPort;
    }

    // Default filters for Espressif USB-Serial/JTAG and Seeed Studio XIAO ESP32-C6
    export let filters: SerialPortFilter[] = [
        { usbVendorId: 0x303A, usbProductId: 0x1001 }, // Espressif USB JTAG/serial debug unit
        { usbVendorId: 0x303A }, // Other Espressif USB-Serial/JTAG devices
        { usbVendorId: 0x2886, usbProductId: 0x0048 }, // Seeed Studio XIAO ESP32-C6
    ];

    export function setFilters(f: SerialPortFilter[]) {
        filters = f;
    }

    export let isEnabled = false;
    let available: boolean | undefined = undefined;
    let activePort: SerialPort | undefined = undefined;

    export function isAvailable(): boolean {
        return !!available;
    }

    export function setEnabled(b: boolean) {
        isEnabled = b;
    }

    export async function checkAvailableAsync(): Promise<boolean> {
        if (available !== undefined)
            return available;
        available = typeof navigator !== "undefined" && !!navigator.serial;
        return available;
    }

    export async function getReasonUnavailable(): Promise<string> {
        if (typeof navigator === "undefined" || !navigator.serial)
            return "notimpl";
        return "unknown";
    }

    export async function pairAsync(): Promise<boolean> {
        if (!navigator?.serial)
            return false;
        try {
            const port = await navigator.serial.requestPort({ filters });
            if (port) {
                activePort = port;
                return true;
            }
        } catch (e) {
            if (e && (e.name === "NotFoundError" || e.code === 8)) {
                return false;
            }
            throw e;
        }
        return false;
    }

    export async function forgetDeviceAsync(): Promise<boolean> {
        if (!activePort)
            return false;
        const p = activePort;
        activePort = undefined;
        try {
            if (p.forget)
                await p.forget();
            return true;
        } catch {
            return false;
        }
    }

    export class WebSerialPacketIO implements pxt.packetio.PacketIO {
        port: SerialPort | undefined;
        ready = false;
        connecting = false;
        private reading = false;
        private reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
        private baudRate = 115200;
        private enabled = false;

        onDeviceConnectionChanged = (connect: boolean) => { };
        onConnectionChanged = () => { };
        onData = (v: Uint8Array) => { };
        onError = (e: Error) => { };
        onEvent = (v: Uint8Array) => { };
        onSerial = (v: Uint8Array, isErr: boolean) => { };

        constructor() {
            this.handleConnected = this.handleConnected.bind(this);
            this.handleDisconnected = this.handleDisconnected.bind(this);
        }

        private log(msg: string) {
            pxt.debug(`webserial: ${msg}`);
        }

        error(msg: string): any {
            throw new Error(`WebSerial: ${msg}`);
        }

        isConnecting(): boolean {
            return this.connecting;
        }

        isConnected(): boolean {
            return !!this.port && this.ready;
        }

        enable() {
            if (this.enabled) return;
            this.enabled = true;
            navigator?.serial?.addEventListener("connect", this.handleConnected);
            navigator?.serial?.addEventListener("disconnect", this.handleDisconnected);
        }

        disable() {
            if (!this.enabled) return;
            this.enabled = false;
            navigator?.serial?.removeEventListener("connect", this.handleConnected);
            navigator?.serial?.removeEventListener("disconnect", this.handleDisconnected);
        }

        private handleConnected(ev: SerialConnectionEvent) {
            this.log("serial device connected");
            if (!this.port) {
                this.onDeviceConnectionChanged?.(true);
            }
        }

        private handleDisconnected(ev: SerialConnectionEvent) {
            this.log("serial device disconnected");
            if ((ev.target as unknown as SerialPort) === this.port) {
                this.ready = false;
                this.reading = false;
                this.port = undefined;
                activePort = undefined;
                this.onDeviceConnectionChanged?.(false);
                this.onConnectionChanged?.();
            }
        }

        async disposeAsync(): Promise<void> {
            this.disable();
            await this.disconnectAsync();
        }

        private async findPortAsync(): Promise<SerialPort | undefined> {
            if (activePort)
                return activePort;
            if (!navigator?.serial)
                return undefined;
            const ports = await navigator.serial.getPorts();
            if (ports.length > 0) {
                activePort = ports[0];
                return activePort;
            }
            return undefined;
        }

        async reconnectAsync(): Promise<void> {
            this.connecting = true;
            this.onConnectionChanged?.();
            try {
                const port = await this.findPortAsync();
                if (!port) {
                    const err: any = new Error("No Web Serial device found");
                    err.type = "devicenotfound";
                    throw err;
                }
                this.port = port;
                await this.openForSerialAsync();
                this.ready = true;
            } finally {
                this.connecting = false;
                this.onConnectionChanged?.();
            }
        }

        async openForSerialAsync(): Promise<void> {
            if (!this.port)
                return;
            if (!this.port.readable || !this.port.writable) {
                await this.port.open({ baudRate: this.baudRate });
            }
            this.startReadLoop();
        }

        async pauseForFlashingAsync(): Promise<SerialPort> {
            this.reading = false;
            if (this.reader) {
                try {
                    await this.reader.cancel();
                } catch { }
                try {
                    this.reader.releaseLock();
                } catch { }
                this.reader = undefined;
            }
            if (!this.port) {
                const port = await this.findPortAsync();
                if (!port) {
                    const err: any = new Error("No Web Serial device found");
                    err.type = "devicenotfound";
                    throw err;
                }
                this.port = port;
            }
            if (this.port.readable || this.port.writable) {
                try {
                    await this.port.close();
                } catch { }
            }
            return this.port;
        }

        private startReadLoop() {
            if (this.reading || !this.port?.readable)
                return;
            this.reading = true;
            const loop = async () => {
                while (this.reading && this.port?.readable) {
                    try {
                        this.reader = this.port.readable.getReader();
                        while (this.reading) {
                            const { value, done } = await this.reader.read();
                            if (done)
                                break;
                            if (value && value.length > 0) {
                                this.onSerial?.(value, false);
                            }
                        }
                    } catch (e) {
                        if (this.reading) {
                            this.log(`read error: ${e?.message || e}`);
                        }
                        break;
                    } finally {
                        if (this.reader) {
                            try {
                                this.reader.releaseLock();
                            } catch { }
                            this.reader = undefined;
                        }
                    }
                }
                this.reading = false;
            };
            loop();
        }

        async disconnectAsync(): Promise<void> {
            this.ready = false;
            this.reading = false;
            if (this.reader) {
                try {
                    await this.reader.cancel();
                } catch { }
                try {
                    this.reader.releaseLock();
                } catch { }
                this.reader = undefined;
            }
            if (this.port && (this.port.readable || this.port.writable)) {
                try {
                    await this.port.close();
                } catch { }
            }
            this.onConnectionChanged?.();
        }

        async sendPacketAsync(pkt: Uint8Array): Promise<void> {
            // Raw serial transport does not use HF2 packets
        }

        async sendSerialAsync(buf: Uint8Array, useStdErr: boolean): Promise<void> {
            if (!this.port?.writable)
                return;
            const writer = this.port.writable.getWriter();
            try {
                await writer.write(buf);
            } finally {
                writer.releaseLock();
            }
        }
    }

    export function mkWebSerialPacketIOAsync(): Promise<pxt.packetio.PacketIO> {
        const io = new WebSerialPacketIO();
        io.enable();
        return Promise.resolve(io);
    }
}
