import Database from "better-sqlite3";
import type { StateFrom } from "xstate";
import type { orderMachine } from "./orderMachine.js";

// Initialize the database connection.
const db = new Database("orders.db");

/**
 * Sets up the database by creating the status_history table if it doesn't exist.
 */
export function setupDatabase() {
	console.log("Initializing database...");
	const stmt = db.prepare(`
        CREATE TABLE IF NOT EXISTS status_history (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            order_id TEXT NOT NULL,
            status TEXT NOT NULL,
            context TEXT,
            created_at TEXT DEFAULT (datetime('now'))
        );
    `);
	stmt.run();
	console.log("Database initialized successfully.");
}

export function restoreState(
	orderId: string,
): { status: string; context: any } | null {
	console.log(`🔎 Attempting to restore state for Order [${orderId}]...`);
	const stmt = db.prepare(`
        SELECT status, context
        FROM status_history
        WHERE order_id = ?
        ORDER BY id DESC
        LIMIT 1
    `);

	const result = stmt.get(orderId) as
		| { status: string; context: string }
		| undefined;

	if (result) {
		console.log(`✅ State restored to [${result.status}]`);
		return {
			status: result.status,
			context: JSON.parse(result.context), // De-serialize the JSON string
		};
	}

	console.log(`- No existing state found for Order [${orderId}].`);
	return null;
}

/**
 * Persists the current state of the order machine to the database.
 * @param state - The state snapshot from the XState actor.
 */
export function persistState(state: StateFrom<typeof orderMachine>) {
	// Moved from the top level to here!
	// This ensures the table exists before we try to prepare a statement for it.
	const insertStmt = db.prepare(`
        INSERT INTO status_history (order_id, status, context)
        VALUES (@orderId, @status, @context)
    `);

	const orderId = state.context.orderId;
	const currentStatus = state.value;
	const contextJson = JSON.stringify(state.context);

	console.log(
		`🗄️  Persisting state for Order [${orderId}] -> Status [${currentStatus}]`,
	);

	insertStmt.run({
		orderId: orderId,
		status: currentStatus,
		context: contextJson,
	});
}
