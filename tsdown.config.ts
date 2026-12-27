import { defineConfig } from "tsdown";

const features = ["base64", "cobs", "encryption", "jsonl", "png", "text"];

export default defineConfig({
	entry: ["src/index.ts", ...features.map((name) => `src/${name}/index.ts`)],
	outDir: "dist",
	target: "es2022",
	format: "esm",
	outExtensions: () => ({ js: ".js", dts: ".d.ts" }),
	clean: true,
	dts: true,
	treeshake: true,
	sourcemap: false,
	minify: true,
	exports: true,
	// Every file costs import time, so a feature and everything it needs are two
	// files: its entry and one shared chunk.
	outputOptions: {
		codeSplitting: {
			groups: [
				{
					name: "shared",
					test: /src[\\/](shared[\\/][\w-]+|byte-queue|cobs[\\/]frame)\.ts$/,
				},
			],
		},
	},
	plugins: [
		{
			name: "root-reuses-feature-entries",
			resolveId(id, importer) {
				if (!/[\\/]src[\\/]index\.ts$/.test(importer ?? "")) return;
				const name = features.find((feature) => id === `./${feature}`);
				if (!name) return;
				return { id: `./${name}/index.js`, external: "relative" };
			},
		},
	],
});
