/**
 * Compares builds of this package case by case, each in its own process.
 *
 *   node bench/suite.ts [--rounds=3] [--filter=text/] <dist> [<other-dist>]
 */
import { execFile } from "node:child_process";
import { cpus } from "node:os";
import { resolve } from "node:path";
import { PerformanceObserver, performance } from "node:perf_hooks";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs, promisify } from "node:util";
import { cases } from "./cases.ts";

const ENTRIES = [
	"index",
	"base64/index",
	"cobs/index",
	"encryption/index",
	"jsonl/index",
	"png/index",
	"text/index",
];
const execute = promisify(execFile);
const self = fileURLToPath(import.meta.url);
const entryUrl = (dist: string, entry: string) =>
	pathToFileURL(resolve(dist, `${entry}.js`)).href;

function median(values: number[]): number {
	return values.toSorted((a, b) => a - b)[values.length >> 1] ?? Number.NaN;
}

async function measureTime(run: () => Promise<unknown>): Promise<number> {
	const warmUntil = performance.now() + 150;
	do await run();
	while (performance.now() < warmUntil);

	const samples: number[] = [];
	const until = performance.now() + 250;
	do {
		const startedAt = performance.now();
		await run();
		samples.push(performance.now() - startedAt);
	} while (samples.length < 5 || performance.now() < until);
	return median(samples);
}

/**
 * With a young generation larger than the workload no collection happens, so
 * the growth of the heap equals the bytes allocated.
 */
async function measureAllocation(run: () => Promise<unknown>) {
	for (let i = 0; i < 5; i++) await run();
	globalThis.gc?.();
	await new Promise((done) => setTimeout(done, 10));
	let collections = 0;
	const observer = new PerformanceObserver((list) => {
		collections += list.getEntries().length;
	});
	observer.observe({ entryTypes: ["gc"] });
	const before = process.memoryUsage();
	await run();
	const after = process.memoryUsage();
	await new Promise((done) => setTimeout(done, 10));
	observer.disconnect();
	return {
		heap: after.heapUsed - before.heapUsed,
		buffers: after.arrayBuffers - before.arrayBuffers,
		collections,
	};
}

async function worker(mode: string, dist: string, name: string) {
	if (mode === "import") {
		const startedAt = performance.now();
		await import(entryUrl(dist, name));
		return performance.now() - startedAt;
	}
	const benchCase = cases[name];
	if (!benchCase) throw new Error(`Unknown case: ${name}`);
	const run = await benchCase.setup(await import(entryUrl(dist, "index")));
	return mode === "time" ? measureTime(run) : measureAllocation(run);
}

async function spawn<T>(mode: string, dist: string, name: string): Promise<T> {
	const flags =
		mode === "alloc"
			? [
					"--expose-gc",
					"--min-semi-space-size=512",
					"--max-semi-space-size=512",
				]
			: [];
	const { stdout } = await execute(process.execPath, [
		...flags,
		self,
		`--worker=${mode}`,
		`--case=${name}`,
		dist,
	]);
	return JSON.parse(stdout);
}

/** Alternates the builds so machine noise hits both of them equally. */
async function interleave<T>(
	rounds: number,
	dists: string[],
	mode: string,
	name: string,
): Promise<T[][]> {
	const results: T[][] = dists.map(() => []);
	for (let round = 0; round < rounds; round++) {
		for (const [index, dist] of dists.entries()) {
			results[index]?.push(await spawn<T>(mode, dist, name));
		}
	}
	return results;
}

const row = (...cells: unknown[]) => console.log(`| ${cells.join(" | ")} |`);
const ratio = (values: number[]) =>
	values.length < 2
		? []
		: [`${((values[0] ?? 0) / (values[1] ?? 1)).toFixed(2)}x`];
const reduction = (values: number[]) =>
	values.length < 2
		? []
		: [`${(100 * ((values[1] ?? 0) / (values[0] ?? 1) - 1)).toFixed(1)}%`];
const head = (title: string, labels: string[], change: string) => {
	const cells = [title, ...labels, ...(labels.length > 1 ? [change] : [])];
	console.log("");
	row(...cells);
	row(...cells.map((_, index) => (index === 0 ? "---" : "---:")));
};

const { values, positionals } = parseArgs({
	allowPositionals: true,
	options: {
		case: { type: "string" },
		filter: { type: "string", default: "" },
		only: { type: "string" },
		rounds: { type: "string", default: "3" },
		worker: { type: "string" },
	},
});

if (values.worker) {
	const result = await worker(
		values.worker,
		positionals[0] ?? "dist",
		values.case ?? "",
	);
	console.log(JSON.stringify(result));
} else {
	const dists = positionals.length > 0 ? positionals : ["dist"];
	const rounds = Number(values.rounds);
	const names = Object.keys(cases).filter((name) =>
		name.includes(values.filter),
	);
	const enabled = (section: string) =>
		values.only === undefined || values.only === section;
	console.log(
		`Node.js ${process.version}, ${process.platform}/${process.arch}, ${cpus()[0]?.model}, ${rounds} rounds`,
	);

	if (enabled("time")) {
		head("time per operation (ms)", dists, "speedup");
		for (const name of names) {
			const times = (await interleave<number>(rounds, dists, "time", name)).map(
				median,
			);
			row(name, ...times.map((time) => time.toFixed(3)), ...ratio(times));
		}
	}
	if (enabled("alloc")) {
		head(
			"allocated per operation (KiB, JS heap + ArrayBuffer)",
			dists,
			"change",
		);
		const measure = (name: string) =>
			dists.map(async (dist) => {
				const { heap, buffers, collections } = await spawn<{
					heap: number;
					buffers: number;
					collections: number;
				}>("alloc", dist, name);
				return {
					label: `${(heap / 1024).toFixed(1)} + ${(buffers / 1024).toFixed(1)}${collections > 0 ? " (GC ran)" : ""}`,
					total: heap + buffers,
				};
			});
		// Allocation counts do not depend on timing, so these may run in parallel.
		const results = new Map<string, { label: string; total: number }[]>();
		const pending = [...names];
		await Promise.all(
			[1, 2, 3].map(async () => {
				for (let name = pending.shift(); name; name = pending.shift()) {
					results.set(name, await Promise.all(measure(name)));
				}
			}),
		);
		for (const name of names) {
			const totals = results.get(name) ?? [];
			row(
				name,
				...totals.map(({ label }) => label),
				...reduction(totals.map(({ total }) => total)),
			);
		}
	}
	if (enabled("import")) {
		head("import (ms)", dists, "change");
		for (const entry of ENTRIES) {
			const times = (
				await interleave<number>(rounds * 4, dists, "import", entry)
			).map(median);
			row(entry, ...times.map((time) => time.toFixed(2)), ...reduction(times));
		}
	}
}
