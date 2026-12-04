import {parseArgs} from "node:util";
import {channels} from "./channels";
import {loadEngineConfig} from "./config";
import {createEngine} from "./engines";
import {souls} from "./souls";

const usage = [
  "Usage: main --channel=<channel> --soul=<soul>",
  `  channels: ${Object.keys(channels).join(", ")}`,
  `  souls:    ${Object.keys(souls).join(", ")}`,
  "  engine is selected by ENGINE in .env (api | cli)"
].join("\n");

function fail(message: string): never {
  console.error(`${message}\n${usage}`);
  process.exit(1);
}

let values: {channel?: string; soul?: string};
try {
  ({values} = parseArgs({options: {channel: {type: "string"}, soul: {type: "string"}}}));
} catch (error) {
  fail(error instanceof Error ? error.message : String(error));
}

const {channel: inputChannel, soul: inputSoul} = values;
if (!inputChannel || !inputSoul) fail("Both --channel and --soul are required.");

// 맵이 일반 객체라 toString 같은 프로토타입 키가 걸리지 않게 자기 키인지 먼저 본다
if (!Object.hasOwn(channels, inputChannel)) fail(`Unknown channel: ${inputChannel}`);
const start = channels[inputChannel];

if (!Object.hasOwn(souls, inputSoul)) fail(`Unknown soul: ${inputSoul}`);
const soul = souls[inputSoul];

async function main(): Promise<void> {
  const engine = createEngine(loadEngineConfig());
  await start(soul, engine);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
