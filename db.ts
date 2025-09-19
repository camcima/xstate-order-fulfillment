import Database from "better-sqlite3";
import type { AnyMachineSnapshot } from "xstate";

// Initialize the database connection.
const db = new Database("orders.db");

/**
 * Sets up the database. Renames the table to order_status and adds timeout columns.
 */
export function setupDatabase() {
	console.log("Initializing database...");
	// Note: In a real production environment, you would use a migration tool
	// to handle table renames and alterations. For this exercise, we can drop the old table.
	db.exec(`
        CREATE TABLE IF NOT EXISTS order_status (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            order_id TEXT NOT NULL UNIQUE, -- order_id must be unique for upserting
            status TEXT NOT NULL,
            context TEXT,
            expires_at TEXT, -- When the state is set to expire
            expired_at TEXT, -- When the timeout was actually processed
            created_at TEXT DEFAULT (datetime('now')),
            updated_at TEXT DEFAULT (datetime('now'))
        );
    `);
	console.log("Database initialized successfully.");
}

/**
 * Persists the current state via UPSERT. Calculates expires_at if a timeout is defined.
 * @param state - The state snapshot from the XState actor.
 */
export function persistState(state: AnyMachineSnapshot) {
	const upsertStmt = db.prepare(`
        INSERT INTO order_status (order_id, status, context, expires_at, updated_at)
        VALUES (@orderId, @status, @context, @expiresAt, datetime('now'))
        ON CONFLICT(order_id) DO UPDATE SET
            status = excluded.status,
            context = excluded.context,
            expires_at = excluded.expires_at,
            updated_at = datetime('now')
    `);

	const orderId = state.context.orderId;
	const currentStatus = state.value;
	const contextJson = JSON.stringify(state.context);

	// Check if the current state has a timeout defined in its meta-data
	const timeoutSeconds =
		state.getMeta()?.[`orderFulfillment.${currentStatus}`]?.timeoutSeconds;
	let expiresAt = null;
	if (timeoutSeconds) {
		const expiryDate = new Date(Date.now() + timeoutSeconds * 1000);
		expiresAt = expiryDate.toISOString();
		console.log(`- State has a timeout. Setting expires_at to: ${expiresAt}`);
	}

	console.log(
		`🗄️  Persisting state for Order [${orderId}] -> Status [${currentStatus}]`,
	);

	upsertStmt.run({
		orderId: orderId,
		status: currentStatus,
		context: contextJson,
		expiresAt: expiresAt,
	});
}

/**
 * Retrieves the latest state for a given order ID from the database.
 * @param orderId The ID of the order to restore.
 */
export function restoreState(
	orderId: string,
): { status: string; context: any; expires_at: string | null } | null {
	console.log(`🔎 Attempting to restore state for Order [${orderId}]...`);
	const stmt = db.prepare(`
        SELECT status, context, expires_at FROM order_status WHERE order_id = ?
    `);
	const result = stmt.get(orderId) as
		| { status: string; context: string; expires_at: string | null }
		| undefined;
	if (result) {
		console.log(`✅ State restored to [${result.status}]`);
		return {
			status: result.status,
			context: JSON.parse(result.context),
			expires_at: result.expires_at,
		};
	}
	console.log(`- No existing state found for Order [${orderId}].`);
	return null;
}

/**
 * Finds all orders that have passed their expiration time and haven't been processed yet.
 * @returns An array of order IDs.
 */
export function checkTimeouts(): string[] {
	console.log(`Checking for timed out orders...`);
	const stmt = db.prepare(`
        SELECT order_id FROM order_status
        WHERE expires_at IS NOT NULL
        	AND expired_at IS NULL
        	AND expires_at < strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
    `);
	const results = stmt.all() as { order_id: string }[];
	const orderIds = results.map((r) => r.order_id);
	if (orderIds.length > 0) {
		console.log(`Found ${orderIds.length} expired order(s):`, orderIds);
	} else {
		console.log(`No expired orders found.`);
	}
	return orderIds;
}

/**
 * Marks an order as having had its timeout processed.
 * @param orderId The ID of the order to update.
 */
export function markAsExpired(orderId: string) {
	console.log(`Marking order [${orderId}] as expired.`);
	const stmt = db.prepare(`
        UPDATE order_status
        SET expired_at = datetime('now')
        WHERE order_id = ?
    `);
	stmt.run(orderId);
}
