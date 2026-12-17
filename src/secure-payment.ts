import {
  startRegistration,
  AuthenticationResponseJSON,
  RegistrationResponseJSON,
  WebAuthnAbortService,
} from "@simplewebauthn/browser";

import {PasskeyApiClient} from "./api/passkey-api-client";
import {TokenCache} from "./token-cache";
import {handleErrorResponse, handleWebAuthnError} from "./helpers";
import {AuthsignalResponse, ErrorCode} from "./types";
import {Authenticator} from "./api/types/shared";
import {runUserCeremony, throwIfCeremonySuperseded} from "./webauthn-ceremony";

type SecurePaymentOptions = {
  baseUrl: string;
  tenantId: string;
  anonymousId: string;
  onTokenExpired?: () => void;
  enableLogging: boolean;
};

type EnrollParams = {
  token?: string;
  instrumentDisplayName?: string;
};

type EnrollResponse = {
  token?: string;
  userAuthenticator?: Authenticator;
  registrationResponse?: RegistrationResponseJSON;
};

type VerifyParams = {
  token?: string;
  instrumentIcon?: string;
};

type VerifyResponse = {
  isVerified: boolean;
  token?: string;
  userId?: string;
  userAuthenticatorId?: string;
  username?: string;
  displayName?: string;
  authenticationResponse?: AuthenticationResponseJSON;
};

type PaymentRequestWithAvailability = typeof PaymentRequest & {
  securePaymentConfirmationAvailability?: () => Promise<string>;
};

const DEFAULT_INSTRUMENT_ICON =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAUCAIAAABj86gYAAAAIUlEQVR42mOYs3g9TRHDqAWjFoxaMGrBqAWjFoxaQAwCAGhM0z3cyJdZAAAAAElFTkSuQmCC";

export class SecurePayment {
  private api: PasskeyApiClient;
  private anonymousId: string;
  private cache = TokenCache.shared;
  private enableLogging = false;

  constructor({baseUrl, tenantId, anonymousId, onTokenExpired, enableLogging}: SecurePaymentOptions) {
    this.api = new PasskeyApiClient({baseUrl, tenantId, onTokenExpired});
    this.anonymousId = anonymousId;
    this.enableLogging = enableLogging;
  }

  async isAvailable(): Promise<boolean> {
    if (typeof window === "undefined" || typeof window.PaymentRequest === "undefined") {
      return false;
    }

    const PaymentRequestClass = window.PaymentRequest as PaymentRequestWithAvailability;

    try {
      if (PaymentRequestClass.securePaymentConfirmationAvailability) {
        return (await PaymentRequestClass.securePaymentConfirmationAvailability()) === "available";
      }

      const request = new PaymentRequestClass(
        [
          {
            supportedMethods: "secure-payment-confirmation",
            data: {
              rpId: window.location.hostname,
              credentialIds: [new Uint8Array(1)],
              challenge: new Uint8Array(1),
              instrument: {displayName: "x", icon: DEFAULT_INSTRUMENT_ICON},
              payeeName: "x",
            },
          },
        ],
        {total: {label: "x", amount: {currency: "USD", value: "0"}}}
      );

      return await request.canMakePayment();
    } catch {
      return false;
    }
  }

  async enroll(params: EnrollParams = {}): Promise<AuthsignalResponse<EnrollResponse>> {
    return runUserCeremony(
      (ceremonyId) => this.performEnroll(params, ceremonyId),
      (response) => Boolean(response.data)
    );
  }

  async verify(params: VerifyParams = {}): Promise<AuthsignalResponse<VerifyResponse>> {
    return runUserCeremony(
      (ceremonyId) => this.performVerify(params, ceremonyId),
      (response) => Boolean(response.data?.isVerified)
    );
  }

  private async performEnroll(
    {token, instrumentDisplayName}: EnrollParams,
    ceremonyId: number
  ): Promise<AuthsignalResponse<EnrollResponse>> {
    const userToken = token ?? this.cache.token;

    if (!userToken) {
      return this.cache.handleTokenNotSetError();
    }

    const optionsResponse = await this.api.registrationOptions({
      token: userToken,
      securePaymentConfirmation: true,
      instrumentDisplayName,
    });

    if ("error" in optionsResponse) {
      return handleErrorResponse({errorResponse: optionsResponse, enableLogging: this.enableLogging});
    }

    try {
      throwIfCeremonySuperseded(ceremonyId);

      const registrationResponse = await startRegistration({optionsJSON: optionsResponse.options});

      const addAuthenticatorResponse = await this.api.addAuthenticator({
        registrationCredential: registrationResponse,
        token: userToken,
        challengeId: optionsResponse.challengeId,
      });

      if ("error" in addAuthenticatorResponse) {
        return handleErrorResponse({errorResponse: addAuthenticatorResponse, enableLogging: this.enableLogging});
      }

      if (addAuthenticatorResponse.accessToken) {
        this.cache.token = addAuthenticatorResponse.accessToken;
      }

      return {
        data: {
          token: addAuthenticatorResponse.accessToken,
          userAuthenticator: addAuthenticatorResponse.userAuthenticator,
          registrationResponse,
        },
      };
    } catch (e) {
      handleWebAuthnError(e);

      throw e;
    }
  }

  private async performVerify(
    {token, instrumentIcon = DEFAULT_INSTRUMENT_ICON}: VerifyParams,
    ceremonyId: number
  ): Promise<AuthsignalResponse<VerifyResponse>> {
    const userToken = token ?? this.cache.token;

    if (!userToken) {
      return this.cache.handleTokenNotSetError();
    }

    const optionsResponse = await this.api.authenticationOptions({
      token: userToken,
      securePaymentConfirmation: true,
    });

    if ("error" in optionsResponse) {
      return handleErrorResponse({errorResponse: optionsResponse, enableLogging: this.enableLogging});
    }

    const {options, payment, paymentInstruments, challengeId} = optionsResponse;

    if (!payment) {
      throw new Error("No payment was returned for this action");
    }

    const credentialIds = (options.allowCredentials ?? []).map((credential) => base64UrlToBuffer(credential.id));

    if (credentialIds.length === 0) {
      return {
        error: "No payment passkey is enrolled for this user.",
        errorCode: ErrorCode.credential_not_found,
        errorDescription: "No payment passkey is enrolled for this user.",
      };
    }

    const instrumentDisplayName = payment.instrumentDisplayName ?? paymentInstruments?.[0]?.displayName;

    if (!instrumentDisplayName) {
      throw new Error("instrumentDisplayName is required to show the payment confirmation");
    }

    throwIfCeremonySuperseded(ceremonyId);

    WebAuthnAbortService.cancelCeremony();

    const request = new PaymentRequest(
      [
        {
          supportedMethods: "secure-payment-confirmation",
          data: {
            rpId: options.rpId ?? window.location.hostname,
            challenge: base64UrlToBuffer(options.challenge),
            credentialIds,
            instrument: {displayName: instrumentDisplayName, icon: instrumentIcon},
            payeeName: payment.payeeName,
            ...(payment.payeeOrigin && {payeeOrigin: payment.payeeOrigin}),
            timeout: options.timeout ?? 60000,
          },
        },
      ],
      {total: {label: "Total", amount: {currency: payment.currency, value: payment.amount}}}
    );

    const paymentResponse = await request.show();

    await paymentResponse.complete("success");

    const authenticationResponse = toAuthenticationResponseJSON(paymentResponse.details as PublicKeyCredential);

    const verifyResponse = await this.api.verify({
      authenticationCredential: authenticationResponse,
      token: userToken,
      deviceId: this.anonymousId,
      challengeId,
    });

    if ("error" in verifyResponse) {
      return handleErrorResponse({errorResponse: verifyResponse, enableLogging: this.enableLogging});
    }

    if (verifyResponse.accessToken) {
      this.cache.token = verifyResponse.accessToken;
    }

    const {accessToken, userId, userAuthenticatorId, username, userDisplayName, isVerified} = verifyResponse;

    return {
      data: {
        isVerified,
        token: accessToken,
        userId,
        userAuthenticatorId,
        username,
        displayName: userDisplayName,
        authenticationResponse,
      },
    };
  }
}

function base64UrlToBuffer(base64Url: string): ArrayBuffer {
  const base64 = base64Url.replace(/-/g, "+").replace(/_/g, "/");
  const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), "=");
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);

  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }

  return bytes.buffer;
}

function bufferToBase64Url(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = "";

  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }

  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function toAuthenticationResponseJSON(credential: PublicKeyCredential): AuthenticationResponseJSON {
  const response = credential.response as AuthenticatorAssertionResponse;

  return {
    id: credential.id,
    rawId: bufferToBase64Url(credential.rawId),
    type: "public-key",
    clientExtensionResults: credential.getClientExtensionResults(),
    authenticatorAttachment: (credential.authenticatorAttachment ??
      undefined) as AuthenticationResponseJSON["authenticatorAttachment"],
    response: {
      clientDataJSON: bufferToBase64Url(response.clientDataJSON),
      authenticatorData: bufferToBase64Url(response.authenticatorData),
      signature: bufferToBase64Url(response.signature),
      userHandle: response.userHandle ? bufferToBase64Url(response.userHandle) : undefined,
    },
  };
}
