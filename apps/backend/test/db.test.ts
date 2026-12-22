import { describe, expect, it } from "bun:test";
import { Elysia } from "elysia";

import { createDb } from "../src/db";

describe("createDb", () => {
	it("returns a client that Elysia shares between route groups without copying it", () => {
		const db = createDb("file::memory:");
		if (!db) throw new Error("Database was not created");
		let copies = 0;
		Object.defineProperty(db, "probe", {
			enumerable: true,
			get: () => {
				copies += 1;
			},
		});
		const routeGroup = () => new Elysia().decorate({ db });

		new Elysia().use(routeGroup()).use(routeGroup());

		expect(copies).toBe(0);
	});
});
