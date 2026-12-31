// Runs the built accessory on HAP-NodeJS with a pretend PC. Touches no lights and no HomeKit home.
//   npm run build && npm test
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const hap = await import(createRequire(require.resolve('homebridge')).resolve('@homebridge/hap-nodejs'))
const { OpenRgbPlatformAccessory } = require('../dist/platformAccessory.js')
const { Service, Characteristic: C, ColorUtils, AdaptiveLightingController } = hap

const sent = []
function make(context = {}) {
  const device = { name: 'PC', deviceId: 0, serial: 'SN1', description: 'Fake', colors: [{ red: 1, green: 1, blue: 1 }], modes: [{ id: 0, name: 'Direct' }], activeMode: 0 }
  const acc = new hap.Accessory('PC', hap.uuid.generate('pc'))
  const accessory = { UUID: 'pc', context: { device, server: {}, ...context }, getService: s => acc.getService(s), addService: s => acc.addService(s), configureController: c => { accessory.controller = c } }
  const platform = {
    Service, Characteristic: C, api: { hap }, log: { debug() {}, info() {}, warn: console.warn }, genUuid: () => 'pc',
    rgbConnection: async (_, f) => f({ updateMode: async () => {}, updateLeds: async (_, l) => { sent.push(l[0]) } }, [device]),
    getDeviceLedWhiteBalances: () => [], getDeviceLedTints: () => [], getDeviceLedSaturations: () => [],
  }
  const it = new OpenRgbPlatformAccessory(platform, accessory), light = acc.getService(Service.Lightbulb)
  return { it, accessory, light, write: (c, v, ctx) => light.getCharacteristic(c).handleSetRequest(v, undefined, ctx), read: c => light.getCharacteristic(c).handleGetRequest() }
}
let failed = 0
const test = async (name, f) => { try { await f(); console.log('ok  ', name) } catch (e) { failed++; console.log('FAIL', name, '-', e.message.split('\n')[0]) } }
const near = (a, b) => assert.ok(Math.abs(a - b) <= 1, `${a} is not ${b}`)
const orange = { On: true, Hue: 10, Saturation: 94, Brightness: 100, ColorTemperature: 300 }
const white = ColorUtils.colorTemperatureToHueAndSaturation(203)

await test('a temperature replaces the old color', async () => {
  const x = make({ states: { ...orange } })
  await x.write(C.ColorTemperature, 203)
  near(await x.read(C.Hue), white.hue); near(await x.read(C.Saturation), white.saturation)
  near(x.accessory.context.states.Hue, white.hue)
  assert.equal(x.accessory.context.useColorTemp, true)
  assert.ok(sent.at(-1).blue > 180, 'the LEDs get the white')
})
await test('clients are told', async () => {
  const x = make({ states: { ...orange } }), told = []
  await x.write(C.Hue, 10); await x.write(C.Saturation, 94)
  for (const c of [C.Hue, C.Saturation]) x.light.getCharacteristic(c).on('change', e => told.push(e.reason))
  await x.write(C.ColorTemperature, 203)
  assert.deepEqual(told, ['update', 'update'])
})
await test('a color still wins afterwards', async () => {
  const x = make({ states: { ...orange } })
  await x.write(C.ColorTemperature, 203)
  await Promise.all([x.write(C.Hue, 240), x.write(C.Saturation, 100)])
  assert.equal(await x.read(C.Hue), 240); assert.equal(x.accessory.context.useColorTemp, false)
  assert.ok(sent.at(-1).blue === 255 && sent.at(-1).red === 0)
})
await test('adaptive lighting stays on through its own writes', async () => {
  const x = make({ states: { ...orange } }), al = x.accessory.controller
  assert.ok(al instanceof AdaptiveLightingController)
  let off = 0
  al.disableAdaptiveLighting = () => { off++ }
  for (const c of [C.Hue, C.Saturation, C.ColorTemperature]) x.light.getCharacteristic(c).on('change', e => al.handleCharacteristicManualWritten(e))
  await x.write(C.ColorTemperature, 203, { controller: al, omitEventUpdate: true })
  near(await x.read(C.Hue), white.hue)
  assert.equal(off, 0)
  await x.write(C.Hue, 240)
  assert.equal(off, 1, 'a person picking a color still turns it off')
})
await test('a stale color saved before the patch is right after a restart', async () => {
  const x = make({ states: { ...orange, ColorTemperature: 203 }, useColorTemp: true })
  near(await x.read(C.Hue), white.hue); near(await x.read(C.Saturation), white.saturation)
})
await test('a saved color survives a restart', async () => {
  const x = make({ states: { ...orange }, useColorTemp: false })
  assert.equal(await x.read(C.Hue), 10); assert.equal(await x.read(C.Saturation), 94)
})
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
