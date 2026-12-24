import type { IAuthenticateGeneric, Icon, ICredentialTestRequest, ICredentialType, INodeProperties } from 'n8n-workflow';

export class PlatzeoApi implements ICredentialType {
	name = 'platzeoApi';

	displayName = 'Platzeo API';

	icon: Icon = 'file:../nodes/Platzeo/platzeo.svg';

	documentationUrl = 'https://www.platzeo.de/api-referenz';

	properties: INodeProperties[] = [
		{
			displayName: 'API Key',
			name: 'apiKey',
			type: 'string',
			typeOptions: { password: true },
			default: '',
			required: true,
			description: 'In platzeo: Einstellungen, Verbindungen, API-Schlüssel. A key belongs to one restaurant.',
		},
		{
			displayName: 'Base URL',
			name: 'baseUrl',
			type: 'string',
			default: 'https://www.platzeo.de/api/v1',
			required: true,
		},
	];

	authenticate: IAuthenticateGeneric = {
		type: 'generic',
		properties: { headers: { 'X-API-Key': '={{$credentials.apiKey}}' } },
	};

	test: ICredentialTestRequest = {
		request: { baseURL: '={{$credentials.baseUrl}}', url: '/reservations', qs: { limit: 1 } },
	};
}
