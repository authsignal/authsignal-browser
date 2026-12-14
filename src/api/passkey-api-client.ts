import {buildHeaders, handleTokenExpired} from "./helpers";
import {
  AddAuthenticatorRequest,
  AddAuthenticatorResponse,
  AuthenticationOptsRequest,
  AuthenticationOptsResponse,
  ChallengeRequest,
  ChallengeResponse,
  ErrorResponse,
  PasskeyAuthenticatorResponse,
  RegistrationOptsRequest,
  RegistrationOptsResponse,
  VerifyRequest,
  VerifyResponse,
} from "./types/passkey";
import {ApiClientOptions, Authenticator} from "./types/shared";

export class PasskeyApiClient {
  tenantId: string;
  baseUrl: string;
  onTokenExpired?: () => void;

  constructor({baseUrl, tenantId, onTokenExpired}: ApiClientOptions) {
    this.tenantId = tenantId;
    this.baseUrl = baseUrl;
    this.onTokenExpired = onTokenExpired;
  }

  async registrationOptions({
    token,
    username,
    displayName,
    authenticatorAttachment,
    useCookies,
    securePaymentConfirmation,
    instrumentDisplayName,
  }: {token: string} & RegistrationOptsRequest): Promise<RegistrationOptsResponse | ErrorResponse> {
    const body: RegistrationOptsRequest = {
      username,
      displayName,
      ...(authenticatorAttachment !== undefined && {authenticatorAttachment}),
      ...(securePaymentConfirmation && {securePaymentConfirmation}),
      ...(instrumentDisplayName && {instrumentDisplayName}),
    };

    const url = useCookies
      ? `${this.baseUrl}/client/user-authenticators/passkey/registration-options/web`
      : `${this.baseUrl}/client/user-authenticators/passkey/registration-options`;

    const credentials = useCookies ? "include" : "same-origin";

    const response = await fetch(url, {
      method: "POST",
      headers: buildHeaders({token, tenantId: this.tenantId}),
      body: JSON.stringify(body),
      credentials,
    });

    const responseJson = await response.json();

    handleTokenExpired({response: responseJson, onTokenExpired: this.onTokenExpired});

    return responseJson;
  }

  async authenticationOptions({
    token,
    challengeId,
    useCookies,
    securePaymentConfirmation,
  }: {
    token?: string;
  } & AuthenticationOptsRequest): Promise<AuthenticationOptsResponse | ErrorResponse> {
    const response = await fetch(`${this.baseUrl}/client/user-authenticators/passkey/authentication-options`, {
      method: "POST",
      headers: buildHeaders({token, tenantId: this.tenantId}),
      body: JSON.stringify({challengeId, ...(securePaymentConfirmation && {securePaymentConfirmation})}),
      credentials: useCookies ? "include" : "same-origin",
    });

    const responseJson = await response.json();

    handleTokenExpired({response: responseJson, onTokenExpired: this.onTokenExpired});

    return responseJson;
  }

  async authenticationOptionsWeb({token}: {token?: string}): Promise<AuthenticationOptsResponse | ErrorResponse> {
    const response = await fetch(`${this.baseUrl}/client/user-authenticators/passkey/authentication-options/web`, {
      method: "POST",
      headers: buildHeaders({token, tenantId: this.tenantId}),
      body: JSON.stringify({}),
      credentials: "include",
    });

    const responseJson = await response.json();

    handleTokenExpired({response: responseJson, onTokenExpired: this.onTokenExpired});

    return responseJson;
  }

  async addAuthenticator({
    token,
    registrationCredential,
    conditionalCreate,
    challengeId,
    useCookies,
  }: {token: string} & AddAuthenticatorRequest): Promise<AddAuthenticatorResponse | ErrorResponse> {
    const body: AddAuthenticatorRequest = {
      registrationCredential,
      conditionalCreate,
      challengeId,
    };

    const response = await fetch(`${this.baseUrl}/client/user-authenticators/passkey`, {
      method: "POST",
      headers: buildHeaders({token, tenantId: this.tenantId}),
      body: JSON.stringify(body),
      credentials: useCookies ? "include" : "same-origin",
    });

    const responseJson = await response.json();

    handleTokenExpired({response: responseJson, onTokenExpired: this.onTokenExpired});

    return responseJson;
  }

  async verify({
    authenticationCredential,
    token,
    deviceId,
    challengeId,
    useCookies,
  }: {token?: string} & VerifyRequest): Promise<VerifyResponse | ErrorResponse> {
    const body: VerifyRequest = {authenticationCredential, deviceId, challengeId};

    const response = await fetch(`${this.baseUrl}/client/verify/passkey`, {
      method: "POST",
      headers: buildHeaders({token, tenantId: this.tenantId}),
      body: JSON.stringify(body),
      credentials: useCookies ? "include" : "same-origin",
    });

    const responseJson = await response.json();

    handleTokenExpired({response: responseJson, onTokenExpired: this.onTokenExpired});

    return responseJson;
  }

  async getAuthenticators({
    token,
    useCookies,
  }: {
    token?: string;
    useCookies?: boolean;
  }): Promise<Authenticator[] | ErrorResponse> {
    const response = await fetch(`${this.baseUrl}/client/user-authenticators`, {
      method: "GET",
      headers: buildHeaders({token, tenantId: this.tenantId}),
      credentials: useCookies ? "include" : "same-origin",
    });

    const responseJson = await response.json();

    handleTokenExpired({response: responseJson, onTokenExpired: this.onTokenExpired});

    return responseJson;
  }

  async getPasskeyAuthenticator({
    credentialIds,
  }: {
    credentialIds: string[];
  }): Promise<PasskeyAuthenticatorResponse | ErrorResponse> {
    const response = await fetch(`${this.baseUrl}/client/user-authenticators/passkey?credentialIds=${credentialIds}`, {
      method: "GET",
      headers: buildHeaders({tenantId: this.tenantId}),
    });

    if (!response.ok) {
      throw new Error(response.statusText);
    }

    return response.json();
  }

  async challenge({action, idempotencyKey, useCookies}: ChallengeRequest): Promise<ChallengeResponse | ErrorResponse> {
    const url = useCookies ? `${this.baseUrl}/client/challenge/web` : `${this.baseUrl}/client/challenge`;

    const response = await fetch(url, {
      method: "POST",
      headers: buildHeaders({tenantId: this.tenantId}),
      body: JSON.stringify({action, idempotencyKey}),
      credentials: useCookies ? "include" : "same-origin",
    });

    const responseJson = await response.json();

    handleTokenExpired({response: responseJson, onTokenExpired: this.onTokenExpired});

    return responseJson;
  }
}
