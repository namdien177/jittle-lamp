import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";

import * as schema from "./db/schema";

export const createDb = (databaseUrl?: string, authToken?: string) => {
	if (!databaseUrl) {
		return null;
	}

	const client = createClient(
		authToken ? { url: databaseUrl, authToken } : { url: databaseUrl },
	);

	const db = drizzle(client, { schema });
	// Elysia deep-copies shared objects that have no type tag, once per route
	// group. For this client that took most of the app's start-up time.
	Object.defineProperty(db, Symbol.toStringTag, { value: "Database" });
	return db;
};
