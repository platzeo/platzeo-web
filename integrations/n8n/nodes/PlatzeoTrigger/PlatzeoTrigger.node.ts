import { createHmac, timingSafeEqual } from 'crypto';
import type {
	IDataObject,
	IHookFunctions,
	IHttpRequestMethods,
	IN8nHttpFullResponse,
	INodeType,
	INodeTypeDescription,
	IWebhookFunctions,
	IWebhookResponseData,
} from 'n8n-workflow';
import { NodeConnectionTypes, NodeOperationError } from 'n8n-workflow';

async function api(hook: IHookFunctions, method: IHttpRequestMethods, path: string, body?: IDataObject) {
	const { baseUrl } = await hook.getCredentials<{ baseUrl: string }>('platzeoApi');
	return (await hook.helpers.httpRequestWithAuthentication.call(hook, 'platzeoApi', {
		method,
		url: `${baseUrl}${path}`,
		body,
		json: true,
	})) as IDataObject;
}

/** `t=<seconds>,v1=<HMAC-SHA256 of "<t>.<body>">`, as platzeo signs. */
export function isSigned(secret: string, header: string, body: Buffer): boolean {
	const match = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(header);
	if (!match) return false;
	const expected = createHmac('sha256', secret).update(`${match[1]}.`).update(body).digest();
	return timingSafeEqual(expected, Buffer.from(match[2], 'hex'));
}

export class PlatzeoTrigger implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'platzeo Trigger',
		name: 'platzeoTrigger',
		icon: 'file:../Platzeo/platzeo.svg',
		group: ['trigger'],
		version: 1,
		subtitle: '={{$parameter["events"].join(", ")}}',
		description: 'Starts a workflow when something happens in the restaurant',
		defaults: { name: 'platzeo Trigger' },
		inputs: [],
		outputs: [NodeConnectionTypes.Main],
		credentials: [{ name: 'platzeoApi', required: true }],
		webhooks: [{ name: 'default', httpMethod: 'POST', responseMode: 'onReceived', path: 'webhook' }],
		properties: [
			{
				displayName: 'Events',
				name: 'events',
				type: 'multiOptions',
				required: true,
				default: ['reservation.created'],
				options: [
					{ name: 'Activity Booked', value: 'resource_booking.created' },
					{ name: 'Activity Booking Cancelled', value: 'resource_booking.cancelled' },
					{ name: 'Activity Booking Updated', value: 'resource_booking.updated' },
					{ name: 'Event Sign-Up', value: 'event_signup.created' },
					{ name: 'Event Sign-Up Cancelled', value: 'event_signup.cancelled' },
					{ name: 'Event Sign-Up Updated', value: 'event_signup.updated' },
					{ name: 'Guest Created', value: 'guest.created' },
					{ name: 'Guest Updated', value: 'guest.updated' },
					{ name: 'Loyalty Card Created', value: 'loyalty.card.created' },
					{ name: 'Loyalty Reward Redeemed', value: 'loyalty.reward.redeemed' },
					{ name: 'Loyalty Stamp Added', value: 'loyalty.stamp.added' },
					{ name: 'Reservation Cancelled', value: 'reservation.cancelled' },
					{ name: 'Reservation Completed', value: 'reservation.completed' },
					{ name: 'Reservation Confirmed', value: 'reservation.confirmed' },
					{ name: 'Reservation Created', value: 'reservation.created' },
					{ name: 'Reservation No-Show', value: 'reservation.no_show' },
					{ name: 'Reservation Seated', value: 'reservation.seated' },
					{ name: 'Reservation Updated', value: 'reservation.updated' },
					{ name: 'Waitlist Entry Created', value: 'waitlist.created' },
					{ name: 'Waitlist Entry Removed', value: 'waitlist.removed' },
					{ name: 'Waitlist Table Accepted', value: 'waitlist.booked' },
					{ name: 'Waitlist Table Offered', value: 'waitlist.offered' },
				],
			},
		],
	};

	webhookMethods = {
		default: {
			async checkExists(this: IHookFunctions): Promise<boolean> {
				const data = this.getWorkflowStaticData('node');
				if (!data.webhookId) return false;
				const { webhooks } = (await api(this, 'GET', '/webhooks')) as unknown as {
					webhooks: { id: string; url: string; events: string[] }[];
				};
				const wanted = [...(this.getNodeParameter('events') as string[])].sort().join();
				return webhooks.some(
					(w) => w.id === data.webhookId && w.url === this.getNodeWebhookUrl('default') && [...w.events].sort().join() === wanted,
				);
			},
			async create(this: IHookFunctions): Promise<boolean> {
				const made = await api(this, 'POST', '/webhooks', {
					name: `n8n: ${this.getWorkflow().name ?? 'Workflow'}`.slice(0, 100),
					url: this.getNodeWebhookUrl('default'),
					events: this.getNodeParameter('events') as string[],
				});
				const data = this.getWorkflowStaticData('node');
				data.webhookId = made.id;
				data.secret = made.secret;
				return true;
			},
			async delete(this: IHookFunctions): Promise<boolean> {
				const data = this.getWorkflowStaticData('node');
				if (data.webhookId) {
					const { baseUrl } = await this.getCredentials<{ baseUrl: string }>('platzeoApi');
					const response = (await this.helpers.httpRequestWithAuthentication.call(this, 'platzeoApi', {
						method: 'DELETE',
						url: `${baseUrl}/webhooks/${data.webhookId as string}`,
						json: true,
						returnFullResponse: true,
						ignoreHttpStatusErrors: true,
					})) as IN8nHttpFullResponse;
					// 404: somebody has deleted it already. Anything else leaves the
					// webhook in place, and its ID stays for the next try.
					if (response.statusCode !== 404 && (response.statusCode < 200 || response.statusCode > 299)) {
						throw new NodeOperationError(this.getNode(), `platzeo did not remove the webhook (${response.statusCode})`);
					}
				}
				delete data.webhookId;
				delete data.secret;
				return true;
			},
		},
	};

	async webhook(this: IWebhookFunctions): Promise<IWebhookResponseData> {
		const { secret } = this.getWorkflowStaticData('node') as { secret?: string };
		const request = this.getRequestObject();
		const header = this.getHeaderData()['x-platzeo-signature'];
		if (!secret || typeof header !== 'string' || !isSigned(secret, header, request.rawBody)) {
			this.getResponseObject().status(401).json({ message: 'Invalid signature' });
			return { noWebhookResponse: true };
		}
		return { workflowData: [this.helpers.returnJsonArray(this.getBodyData())] };
	}
}
