import { describe, expect, it } from "vitest";
import { assertMaxInFlightRecords, OrderedOutput } from "./ordered-output";

interface Deferred<T> {
	promise: Promise<T>;
	reject(reason: unknown): void;
	resolve(value: T): void;
}

function deferred<T>(): Deferred<T> {
	let resolve: Deferred<T>["resolve"] = () => {};
	let reject: Deferred<T>["reject"] = () => {};
	const promise = new Promise<T>((resolvePromise, rejectPromise) => {
		resolve = resolvePromise;
		reject = rejectPromise;
	});
	return { promise, reject, resolve };
}

function createOutput<T>(): {
	errors: unknown[];
	output: { enqueue(value: T): void; error(reason: unknown): void };
	values: T[];
} {
	const errors: unknown[] = [];
	const values: T[] = [];
	return {
		errors,
		output: {
			enqueue(value) {
				values.push(value);
			},
			error(reason) {
				errors.push(reason);
			},
		},
		values,
	};
}

const settle = () => new Promise((done) => setTimeout(done, 5));

describe("OrderedOutput", () => {
	it("emits a completed job without waiting for another job or the end", async () => {
		const { output, values } = createOutput<number>();
		const queue = new OrderedOutput(1, output);

		await queue.add(async () => 1);
		await settle();

		expect(values).toEqual([1]);
	});

	it("emits results in job order", async () => {
		const { output, values } = createOutput<number>();
		const queue = new OrderedOutput(2, output);
		const first = deferred<number>();
		const second = deferred<number>();

		await queue.add(() => first.promise);
		await queue.add(() => second.promise);
		second.resolve(2);
		await settle();
		expect(values).toEqual([]);

		first.resolve(1);
		await queue.end();
		expect(values).toEqual([1, 2]);
	});

	it("reports a later rejection only after prior output", async () => {
		const { errors, output, values } = createOutput<number>();
		const queue = new OrderedOutput(2, output);
		const first = deferred<number>();
		const failure = new Error("second record failed");

		await queue.add(() => first.promise);
		await queue.add(() => Promise.reject(failure));
		await settle();
		expect(errors).toEqual([]);

		first.resolve(1);
		await expect(queue.end()).rejects.toBe(failure);
		expect(values).toEqual([1]);
		expect(errors).toEqual([failure]);
	});

	it("does not start a job above the limit until the oldest one is emitted", async () => {
		for (const limit of [1, 2, 4]) {
			const { output, values } = createOutput<number>();
			const queue = new OrderedOutput(limit, output);
			const jobs = Array.from({ length: limit }, () => deferred<number>());
			let started = false;

			for (const job of jobs) await queue.add(() => job.promise);
			const next = queue.add(async () => {
				started = true;
				return -1;
			});
			await settle();
			expect(started).toBe(false);

			jobs[0]?.resolve(0);
			await next;
			expect(started).toBe(true);
			expect(values[0]).toBe(0);
		}
	});

	it("does not start new jobs after a failure", async () => {
		const { errors, output } = createOutput<number>();
		const queue = new OrderedOutput(1, output);
		const failure = new Error("first record failed");
		let laterJobStarted = false;

		await queue.add(() => Promise.reject(failure));
		await expect(
			queue.add(async () => {
				laterJobStarted = true;
				return 2;
			}),
		).rejects.toBe(failure);
		await expect(queue.end()).rejects.toBe(failure);

		expect(laterJobStarted).toBe(false);
		expect(errors).toEqual([failure]);
	});

	it("rejects invalid concurrency limits", () => {
		for (const value of [0, -1, 1.5, Number.NaN]) {
			expect(() => assertMaxInFlightRecords(value)).toThrow();
		}
	});
});
