import { defineConfig } from "tsdown";

export default defineConfig({
  entry: "./src/index.ts",
  format: "esm",
  outDir: "./dist",
  clean: true,
  deps: {
    // mongoose is a dependency of this app so that it stays out of the bundle: a second copy
    // of the MongoDB driver makes Better Auth return user IDs that aren't strings.
    alwaysBundle: [/@oauth\/.*/],
  },
});
