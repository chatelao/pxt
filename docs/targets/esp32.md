# ESP32 & ESP32-C6 Targets

PXT supports Espressif SoCs (`esp32`, `esp32-s2`, `esp32-s3`, `esp32-c3`, and `esp32-c6`) using the PXT64 bytecode VM (`nativeType: "vm"`, `useESP: true`) and ESP-IDF (`buildEngine: "dockerespidf"`).

## ESP32-C6 (Seeed Studio XIAO ESP32-C6)

Unlike earlier ESP32 chips, the **ESP32-C6** (`chipId: 13`) is a single-core 32-bit RISC-V SoC with:

- **Unified Flash Cache MMU (`0x42000000`–`0x43000000`):** Both `.flash.text` (`IROM`) and `.flash.rodata` (`DROM`) are mapped into the same virtual address range. [`esp.ts`](../../pxtcompiler/emitter/esp.ts) disambiguates `.flash.rodata` using the `esp_app_desc_t` magic (`0xABCD5432`) and preserves 64 KB MMU page alignment for all mapped segments.
- **USB-Serial/JTAG Flashing (`webSerial: true`):** Because ESP32-C6 uses a fixed-function USB-Serial/JTAG controller (`0x303A:0x1001` / `0x2886:0x0048`) rather than USB OTG, browser one-click flashing and live serial console/plotting use the Web Serial API (`pxtlib/webserial.ts` + `webapp/src/espflasher.ts` powered by `esptool-js`) instead of UF2/HF2.
- **Flash Offsets:** Bootloader at `0x0`, partition table at `0x8000`, and patched PXT VM application at `0x10000`.

### Example `pxtarget.json` Variant

```json
"esp32c6": {
  "serial": {
    "useHF2": false,
    "useEditor": true,
    "log": true
  },
  "compile": {
    "hasHex": true,
    "useESP": true,
    "useUF2": false,
    "flashCodeAlign": 256,
    "webUSB": false,
    "webSerial": true,
    "espChip": "esp32c6",
    "espBootloaderOffset": 0,
    "espFlashAppOffset": 65536,
    "nativeType": "vm",
    "stackAlign": 2
  },
  "compileService": {
    "buildEngine": "dockerespidf",
    "dockerImage": "espressif/idf:v5.5.6",
    "dockerArgs": [],
    "serviceId": "espidfc6"
  }
}
```
