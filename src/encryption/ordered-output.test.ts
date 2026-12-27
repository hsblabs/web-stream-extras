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

describe("OrderedOutput", () => {
	it("emits a completed job without waiting for another job or flush", async () => {
		const { output, values } = createOutput<number>();
		const queue = new OrderedOutput(2, output);
		const job = deferred<number>();

		await queue.add(job.promise);
		job.resolve(1);
		await queue.end();

		expect(values).toEqual([1]);
	});

	it("emits records in schedule order", async () => {
		const { output, values } = createOutput<number>();
		const queue = new OrderedOutput(2, output);
		const first = deferred<number>();
		const second = deferred<number>();

		await queue.add(first.promise);
		const capacity = queue.add(second.promise);
		second.resolve(2);
		expect(values).toEqual([]);
		first.resolve(1);
		await capacity;
		await queue.end();

		expect(values).toEqual([1, 2]);
	});

	it("reports a later rejection only after prior output", async () => {
		const { errors, output, values } = createOutput<number>();
		const queue = new OrderedOutput(2, output);
		const first = deferred<number>();
		const second = deferred<number>();
		const failure = new Error("second record failed");

		await queue.add(first.promise);
		const capacity = queue.add(second.promise);
		second.reject(failure);
		first.resolve(1);
		await capacity;
		await expect(queue.end()).rejects.toBe(failure);

		expect(values).toEqual([1]);
		expect(errors[0]).toBe(failure);
	});

	it("rejects once an earlier job failed", async () => {
		const { errors, output, values } = createOutput<number>();
		const queue = new OrderedOutput(2, output);
		const failure = new Error("first record failed");

		await queue.add(Promise.reject(failure));
		await expect(queue.add(Promise.resolve(2))).rejects.toBe(failure);
		await expect(queue.end()).rejects.toBe(failure);

		expect(values).toEqual([]);
		expect(errors[0]).toBe(failure);
	});

	it("holds back jobs above the limit until the oldest one is emitted", async () => {
		const { output } = createOutput<number>();
		const queue = new OrderedOutput(2, output);
		const first = deferred<number>();
		let admitted = false;

		await queue.add(first.promise);
		const capacity = queue.add(Promise.resolve(2)).then(() => {
			admitted = true;
		});
		await new Promise((done) => setTimeout(done, 5));
		expect(admitted).toBe(false);

		first.resolve(1);
		await capacity;
		expect(admitted).toBe(true);
	});

	it("rejects invalid concurrency limits", () => {
		for (const value of [0, -1, 1.5, Number.NaN]) {
			expect(() => assertMaxInFlightRecords(value)).toThrow();
		}
	});
});
