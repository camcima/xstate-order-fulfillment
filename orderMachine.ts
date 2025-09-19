import { assign, createMachine, fromPromise } from "xstate";

// The context is the machine's extended state, the data it holds.
interface MachineContext {
	orderId: string | null;
	errorMessage?: string;
}

// The events are the named signals that can be sent to the machine.
type MachineEvent =
	| { type: "AUTHORIZE"; orderId: string }
	| { type: "EXPORT_ORDER" }
	| { type: "CANCEL" }
	| { type: "TIMEOUT_EXPIRED" };

// This function simulates calling a payment gateway.
// It will randomly succeed or fail after a 1-second delay.
const authorizePayment = async ({
	input,
}: {
	input: MachineContext;
}): Promise<void> => {
	console.log("Authorizing payment for order:", input.orderId);
	return new Promise((resolve, reject) => {
		setTimeout(() => {
			if (Math.random() > 0.4) {
				// 60% chance of success
				console.log("✅ Payment Authorized");
				resolve();
			} else {
				console.log("❌ Payment Not Authorized");
				reject(new Error("The payment gateway declined the transaction."));
			}
		}, 1000);
	});
};

export const orderMachine = createMachine({
	id: "orderFulfillment",
	initial: "created",
	// The initial context (data) for the machine
	context: {
		orderId: null,
		errorMessage: undefined as string | undefined,
	},
	states: {
		created: {
			on: {
				AUTHORIZE: {
					target: "authorizing",
					// Use 'assign' to update the machine's context
					actions: assign({
						orderId: ({ event }) => event.orderId,
					}),
				},
			},
		},
		authorizing: {
			// 'invoke' is used for side effects like API calls
			invoke: {
				id: "authorizePaymentGateway",
				// Wrap your promise-returning function with fromPromise
				src: fromPromise(authorizePayment),
				input: ({ context }) => ({
					orderId: context.orderId,
				}),
				onDone: {
					target: "authorized",
				},
				onError: {
					target: "not_authorized",
					actions: assign({
						errorMessage: ({ event }) => (event.error as Error).message,
					}),
				},
			},
		},
		not_authorized: {
			on: {
				CANCEL: { target: "canceled" },
			},
		},
		authorized: {
			on: {
				// This is a final state, but we add a transition just in case
				WAIT_FOR_EXPORT: { target: "waiting_for_export" },
			},
			// Immediately transition to the next state upon entering this one
			always: {
				target: "waiting_for_export",
			},
		},
		waiting_for_export: {
			meta: {
				timeoutSeconds: 30,
			},
			on: {
				EXPORT_ORDER: { target: "exported" },
				TIMEOUT_EXPIRED: { target: "canceled" },
			},
		},
		exported: {
			type: "final", // This is a final state; the machine stops here
		},
		canceled: {
			type: "final", // This is also a final state
		},
	},
});
