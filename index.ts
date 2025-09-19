import { createActor } from "xstate";
import { persistState, restoreState, setupDatabase } from "./db.js";
import { orderMachine } from "./orderMachine.js";

// Main function to allow for async operations
async function main() {
	// 1. PARSE COMMAND-LINE ARGUMENTS
	const args = process.argv.slice(2);
	const orderId = args[0];
	const eventToSend = args[1] ? { type: args[1].toUpperCase() } : null;

	if (!orderId) {
		console.error("❌ Error: Please provide an order_id.");
		console.log("Usage: npx tsx index.ts <order_id> [EVENT_TYPE]");
		return;
	}

	// Initialize the database
	setupDatabase();

	// 2. RESTORE OR CREATE STATE
	const restored = restoreState(orderId);
	let actor;

	if (restored) {
		// Create a state definition from the database record
		const stateDefinition = {
			value: restored.status,
			context: restored.context,
		};

		// Use the machine to resolve this into a full state object
		const previousState = orderMachine.resolveState(stateDefinition);

		// Create the actor, starting from the resolved state
		actor = createActor(orderMachine, {
			snapshot: previousState,
		});
	} else {
		// New order: create a new actor from the initial state
		console.log(`- Creating new state machine for Order [${orderId}].`);
		actor = createActor(orderMachine);
	}

	// 3. SUBSCRIBE TO CHANGES FOR PERSISTENCE
	let isInitialSubscription = true; // Flag to ignore the first, immediate state emission
	actor.subscribe((state) => {
		console.log("--------------------");
		console.log("Current State:", state.value);
		console.log("Current Context:", state.context);

		// Only persist if this is NOT the initial state emission
		// and the orderId has been set.
		if (!isInitialSubscription && state.context.orderId) {
			persistState(state);
		}

		// After the first run, all subsequent emissions are from transitions
		isInitialSubscription = false;

		console.log("--------------------\n");
	});

	// 4. START THE ACTOR & SEND EVENTS
	actor.start();

	// If it's a new order, send the initial AUTHORIZE event
	if (!restored) {
		console.log("➡️ Sending initial AUTHORIZE event...");
		actor.send({ type: "AUTHORIZE", orderId });
	}

	// If an event was passed via the command line, send it now
	if (eventToSend) {
		// A small delay to make the log output easier to follow
		setTimeout(
			() => {
				console.log(`➡️ Sending event from CLI: ${eventToSend.type}`);
				actor.send(eventToSend as any); // Use `as any` for simplicity here
			},
			restored ? 100 : 2100,
		); // Wait longer for new orders to authorize
	}
}

main();
