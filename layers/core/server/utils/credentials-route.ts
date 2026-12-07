import { getRouterParam } from 'h3'
import { createCoreRouteHandler } from './core-route'
import { credentialContext } from './credential-resolution'
import { postgresCredentialStorage } from './credential-state-postgres'
import { handleCredentialsRequest } from './credentials-http'

export const credentialsHandler = createCoreRouteHandler(request =>
  handleCredentialsRequest('state', request, credentialContext(), postgresCredentialStorage()),
)

export const credentialRevealHandler = createCoreRouteHandler((request, event) =>
  handleCredentialsRequest('reveal', request, credentialContext(), postgresCredentialStorage(), getRouterParam(event, 'key')),
)
