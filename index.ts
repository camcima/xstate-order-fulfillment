import { createActor } from "xstate";
import {
	checkTimeouts,
	markAsExpired,
	persistState,
	restoreState,
	setupDatabase,
} from "./db.js";
import { orderMachine } from "./orderMachine.js";

// This function contains the logic for a single order
function handleOrder(orderId: string, eventType?: string) {
	const eventToSend = eventType ? { type: eventType.toUpperCase() } : null;

	const restored = restoreState(orderId);
	let actor;

	if (restored) {
		// NEW: Check if the restored state has already expired.
		if (restored.expires_at && new Date(restored.expires_at) < new Date()) {
			console.log(
				`- Order [${orderId}] has already expired. Processing timeout instead of event.`,
			);

			const previousState = orderMachine.resolveState({
				value: restored.status,
				context: restored.context,
			});
			actor = createActor(orderMachine, { snapshot: previousState }).start();

			actor.subscribe(persistState);
			actor.send({ type: "TIMEOUT_EXPIRED" });
			markAsExpired(orderId);

			// Stop further execution for this order to ignore the incoming event.
			return;
		}

		// If not expired, proceed as normal.
		const previousState = orderMachine.resolveState({
			value: restored.status,
			context: restored.context,
		});
		actor = createActor(orderMachine, { snapshot: previousState });
	} else {
		console.log(`- Creating new state machine for Order [${orderId}].`);
		actor = createActor(orderMachine);
	}

	let isInitialSubscription = true;
	actor.subscribe((state) => {
		console.log("--------------------");
		console.log("Current State:", state.value);
		console.log("Current Context:", state.context);
		if (!isInitialSubscription && state.context.orderId) {
			persistState(state);
		}
		isInitialSubscription = false;
		console.log("--------------------\n");
	});

	actor.start();

	if (!restored) {
		console.log("➡️ Sending initial AUTHORIZE event...");
		actor.send({ type: "AUTHORIZE", orderId });
	}

	if (eventToSend) {
		setTimeout(
			() => {
				console.log(`➡️ Sending event from CLI: ${eventToSend.type}`);

				const snapshotBefore = actor.getSnapshot();
				actor.send(eventToSend as any);
				const snapshotAfter = actor.getSnapshot();

				// An unhandled event will not cause a new state snapshot to be created.
				// This works for synchronous transitions.
				if (snapshotBefore === snapshotAfter) {
					console.error(
						`\n❌ Error: Event "${eventToSend.type}" is not a valid event for the current state "${String(snapshotBefore.value)}".\n`,
					);
				}
			},
			restored ? 100 : 2100,
		);
	}
}

// This function handles the cronjob task
async function handleCheckTimeout() {
	const expiredOrderIds = checkTimeouts();

	for (const orderId of expiredOrderIds) {
		console.log(`\nProcessing timeout for order: ${orderId}`);
		const restored = restoreState(orderId);
		if (!restored) {
			console.log(
				`- Could not find order ${orderId} to process timeout. Skipping.`,
			);
			continue;
		}

		const previousState = orderMachine.resolveState({
			value: restored.status,
			context: restored.context,
		});

		const actor = createActor(orderMachine, {
			snapshot: previousState,
		}).start();

		// Persist every change for this actor
		actor.subscribe(persistState);

		actor.send({ type: "TIMEOUT_EXPIRED" });

		// Mark the timeout as processed in the database
		markAsExpired(orderId);
	}
}

// Main entry point
async function main() {
	const command = process.argv[2];
	if (!command) {
		console.error("❌ Error: Please provide a command.");
		console.log("Usage: npx tsx index.ts <order_id> [EVENT_TYPE]");
		console.log("   or: npx tsx index.ts checktimeout");
		return;
	}

	setupDatabase();

	switch (command.toLowerCase()) {
		case "checktimeout":
			await handleCheckTimeout();
			break;
		default: {
			// Assume the command is an orderId
			const orderId = command;
			const eventType = process.argv[3];
			handleOrder(orderId, eventType);
			break;
		}
	}
}

main();
