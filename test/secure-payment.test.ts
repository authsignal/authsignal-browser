import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";

const webAuthnMocks = vi.hoisted(() => ({
  startRegistration: vi.fn(),
  cancelCeremony: vi.fn(),
}));

vi.mock("@simplewebauthn/browser", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@simplewebauthn/browser")>();

  return {
    ...actual,
    startRegistration: webAuthnMocks.startRegistration,
    WebAuthnAbortService: {
      ...actual.WebAuthnAbortService,
      cancelCeremony: webAuthnMocks.cancelCeremony,
    },
  };
});

import {PasskeyApiClient} from "../src/api/passkey-api-client";
import {SecurePayment} from "../src/secure-payment";
import {TokenCache} from "../src/token-cache";
import {ErrorCode} from "../src/types";

const baseUrl = "https://api.example.com";

const registrationResponse = {
  id: "spc-credential-id",
  rawId: "spc-credential-id",
  response: {clientDataJSON: "client-data", attestationObject: "attestation-object"},
  authenticatorAttachment: "platform",
  clientExtensionResults: {payment: {isPayment: true}},
  type: "public-key",
};

const payment = {
  amount: "42.00",
  currency: "USD",
  payeeName: "Example Merchant",
  payeeOrigin: "https://merchant.example",
  instrumentDisplayName: "Visa ••1234",
};

function bytes(...values: number[]) {
  return new Uint8Array(values).buffer;
}

function toBytes(buffer: ArrayBuffer) {
  return Array.from(new Uint8Array(buffer));
}

function jsonResponse(body: unknown) {
  return {ok: true, statusText: "OK", json: vi.fn().mockResolvedValue(body)} as unknown as Response;
}

function requestBody(fetchMock: ReturnType<typeof vi.fn>, index: number) {
  return JSON.parse(fetchMock.mock.calls[index][1].body);
}

function createSecurePayment() {
  return new SecurePayment({baseUrl, tenantId: "tenant-id", anonymousId: "device-id", enableLogging: false});
}

function authenticationOptions(overrides: Record<string, unknown> = {}) {
  return {
    challengeId: "challenge-id",
    options: {
      challenge: "AQID",
      rpId: "issuer.example",
      allowCredentials: [{id: "BAUG", type: "public-key", transports: ["internal"]}],
      timeout: 60000,
      userVerification: "required",
    },
    payment,
    ...overrides,
  };
}

function setupPaymentRequest() {
  const complete = vi.fn().mockResolvedValue(undefined);
  const credential = {
    id: "BAUG",
    rawId: bytes(4, 5, 6),
    type: "public-key",
    authenticatorAttachment: "platform",
    getClientExtensionResults: () => ({}),
    response: {
      clientDataJSON: bytes(251, 255),
      authenticatorData: bytes(7, 8),
      signature: bytes(9),
      userHandle: bytes(10, 11),
    },
  };
  const show = vi.fn().mockResolvedValue({details: credential, complete});
  const constructed: {methodData: PaymentMethodData[]; details: PaymentDetailsInit}[] = [];

  class PaymentRequestMock {
    constructor(methodData: PaymentMethodData[], details: PaymentDetailsInit) {
      constructed.push({methodData, details});
    }

    show = show;
    canMakePayment = vi.fn().mockResolvedValue(true);
  }

  vi.stubGlobal("PaymentRequest", PaymentRequestMock);

  return {complete, show, constructed, PaymentRequestMock};
}

beforeEach(() => {
  TokenCache.shared.token = null;
  webAuthnMocks.startRegistration.mockReset();
  webAuthnMocks.cancelCeremony.mockReset();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("SecurePayment enroll", () => {
  it("requests payment registration options and adds the authenticator", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    webAuthnMocks.startRegistration.mockResolvedValue(registrationResponse);

    const creationOptions = {
      challenge: "challenge",
      rp: {id: "issuer.example"},
      extensions: {payment: {isPayment: true}},
    };

    fetchMock
      .mockResolvedValueOnce(jsonResponse({challengeId: "registration-challenge", options: creationOptions}))
      .mockResolvedValueOnce(jsonResponse({isVerified: true, accessToken: "new-token"}));

    const result = await createSecurePayment().enroll({token: "enroll-token", instrumentDisplayName: "Visa ••1234"});

    expect(fetchMock.mock.calls[0][0]).toBe(`${baseUrl}/client/user-authenticators/passkey/registration-options`);
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe("Bearer enroll-token");
    expect(requestBody(fetchMock, 0)).toEqual({securePaymentConfirmation: true, instrumentDisplayName: "Visa ••1234"});
    expect(webAuthnMocks.startRegistration).toHaveBeenCalledWith({optionsJSON: creationOptions});
    expect(fetchMock.mock.calls[1][0]).toBe(`${baseUrl}/client/user-authenticators/passkey`);
    expect(requestBody(fetchMock, 1)).toEqual({
      registrationCredential: registrationResponse,
      challengeId: "registration-challenge",
    });
    expect(result.data?.token).toBe("new-token");
    expect(TokenCache.shared.token).toBe("new-token");
  });

  it("omits instrumentDisplayName when not provided", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    webAuthnMocks.startRegistration.mockResolvedValue(registrationResponse);

    fetchMock
      .mockResolvedValueOnce(jsonResponse({challengeId: "registration-challenge", options: {}}))
      .mockResolvedValueOnce(jsonResponse({isVerified: true}));

    TokenCache.shared.token = "cached-token";

    await createSecurePayment().enroll();

    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe("Bearer cached-token");
    expect(requestBody(fetchMock, 0)).toEqual({securePaymentConfirmation: true});
  });

  it("returns token_not_set without a token", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const result = await createSecurePayment().enroll();

    expect(result.errorCode).toBe(ErrorCode.token_not_set);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("returns server errors from addAuthenticator", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    webAuthnMocks.startRegistration.mockResolvedValue(registrationResponse);

    fetchMock
      .mockResolvedValueOnce(jsonResponse({challengeId: "registration-challenge", options: {}}))
      .mockResolvedValueOnce(
        jsonResponse({
          error: "forbidden",
          errorDescription: "Secure Payment Confirmation registration did not produce a payment credential.",
        })
      );

    const result = await createSecurePayment().enroll({token: "enroll-token"});

    expect(result.data).toBeUndefined();
    expect(result.errorDescription).toBe(
      "Secure Payment Confirmation registration did not produce a payment credential."
    );
  });
});

describe("SecurePayment verify", () => {
  it("runs the payment confirmation with server data and verifies the assertion", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const {complete, show, constructed} = setupPaymentRequest();

    fetchMock
      .mockResolvedValueOnce(jsonResponse(authenticationOptions()))
      .mockResolvedValueOnce(
        jsonResponse({isVerified: true, accessToken: "verified-token", userId: "user-id", userAuthenticatorId: "ua"})
      );

    const result = await createSecurePayment().verify({
      token: "payment-token",
      instrumentIcon: "https://icon.example/visa.png",
    });

    expect(fetchMock.mock.calls[0][0]).toBe(`${baseUrl}/client/user-authenticators/passkey/authentication-options`);
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe("Bearer payment-token");
    expect(requestBody(fetchMock, 0)).toEqual({securePaymentConfirmation: true});

    expect(webAuthnMocks.cancelCeremony).toHaveBeenCalledTimes(1);
    expect(show).toHaveBeenCalledTimes(1);
    expect(complete).toHaveBeenCalledWith("success");

    const [{methodData, details}] = constructed;
    const data = methodData[0].data;

    expect(methodData[0].supportedMethods).toBe("secure-payment-confirmation");
    expect(data.rpId).toBe("issuer.example");
    expect(toBytes(data.challenge)).toEqual([1, 2, 3]);
    expect(data.credentialIds.map(toBytes)).toEqual([[4, 5, 6]]);
    expect(data.instrument).toEqual({displayName: "Visa ••1234", icon: "https://icon.example/visa.png"});
    expect(data.payeeName).toBe("Example Merchant");
    expect(data.payeeOrigin).toBe("https://merchant.example");
    expect(data.timeout).toBe(60000);
    expect(details.total).toEqual({label: "Total", amount: {currency: "USD", value: "42.00"}});

    expect(fetchMock.mock.calls[1][0]).toBe(`${baseUrl}/client/verify/passkey`);
    expect(requestBody(fetchMock, 1)).toEqual({
      challengeId: "challenge-id",
      deviceId: "device-id",
      authenticationCredential: {
        id: "BAUG",
        rawId: "BAUG",
        type: "public-key",
        clientExtensionResults: {},
        authenticatorAttachment: "platform",
        response: {clientDataJSON: "-_8", authenticatorData: "Bwg", signature: "CQ", userHandle: "Cgs"},
      },
    });

    expect(result.data).toMatchObject({
      isVerified: true,
      token: "verified-token",
      userId: "user-id",
      userAuthenticatorId: "ua",
    });
    expect(TokenCache.shared.token).toBe("verified-token");
  });

  it("falls back to the credential instrument label and a default icon", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const {constructed} = setupPaymentRequest();

    fetchMock
      .mockResolvedValueOnce(
        jsonResponse(
          authenticationOptions({
            payment: {amount: "10.00", currency: "EUR", payeeName: "Shop"},
            paymentInstruments: [{credentialId: "BAUG", displayName: "Mastercard ••9999"}],
          })
        )
      )
      .mockResolvedValueOnce(jsonResponse({isVerified: true}));

    TokenCache.shared.token = "cached-token";

    await createSecurePayment().verify();

    const data = constructed[0].methodData[0].data;

    expect(data.instrument.displayName).toBe("Mastercard ••9999");
    expect(data.instrument.icon).toMatch(/^data:image\/png;base64,/);
    expect(data).not.toHaveProperty("payeeOrigin");
  });

  it("returns credential_not_found when the user has no payment passkey", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const {show} = setupPaymentRequest();

    fetchMock.mockResolvedValueOnce(
      jsonResponse(authenticationOptions({options: {challenge: "AQID", rpId: "issuer.example", allowCredentials: []}}))
    );

    const result = await createSecurePayment().verify({token: "payment-token"});

    expect(result.errorCode).toBe(ErrorCode.credential_not_found);
    expect(show).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("returns authentication-options errors without showing the dialog", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const {show} = setupPaymentRequest();

    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        error: "unauthorized",
        errorDescription: "No Secure Payment Confirmation transaction was set on the action.",
      })
    );

    const result = await createSecurePayment().verify({token: "payment-token"});

    expect(result.errorDescription).toBe("No Secure Payment Confirmation transaction was set on the action.");
    expect(show).not.toHaveBeenCalled();
  });

  it("returns verify errors such as a payment mismatch", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    setupPaymentRequest();

    fetchMock.mockResolvedValueOnce(jsonResponse(authenticationOptions())).mockResolvedValueOnce(
      jsonResponse({
        error: "unauthorized",
        errorDescription: "Secure Payment Confirmation details do not match the transaction set on the action.",
      })
    );

    const result = await createSecurePayment().verify({token: "payment-token"});

    expect(result.data).toBeUndefined();
    expect(result.errorDescription).toBe(
      "Secure Payment Confirmation details do not match the transaction set on the action."
    );
    expect(TokenCache.shared.token).toBeNull();
  });

  it("propagates a cancelled payment dialog without calling verify", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const {show} = setupPaymentRequest();

    show.mockRejectedValueOnce(new DOMException("User closed the Payment Request UI.", "AbortError"));
    fetchMock.mockResolvedValueOnce(jsonResponse(authenticationOptions()));

    await expect(createSecurePayment().verify({token: "payment-token"})).rejects.toMatchObject({
      name: "AbortError",
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("returns token_not_set without a token", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const result = await createSecurePayment().verify();

    expect(result.errorCode).toBe(ErrorCode.token_not_set);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("SecurePayment isAvailable", () => {
  it("uses securePaymentConfirmationAvailability when the browser has it", async () => {
    const {PaymentRequestMock} = setupPaymentRequest();
    const availability = vi.fn().mockResolvedValue("available");
    Object.assign(PaymentRequestMock, {securePaymentConfirmationAvailability: availability});

    await expect(createSecurePayment().isAvailable()).resolves.toBe(true);

    availability.mockResolvedValue("unavailable-no-user-verifying-platform-authenticator");

    await expect(createSecurePayment().isAvailable()).resolves.toBe(false);
  });

  it("falls back to canMakePayment", async () => {
    setupPaymentRequest();

    await expect(createSecurePayment().isAvailable()).resolves.toBe(true);
  });

  it("returns false when PaymentRequest is missing", async () => {
    vi.stubGlobal("PaymentRequest", undefined);

    await expect(createSecurePayment().isAvailable()).resolves.toBe(false);
  });
});

describe("Passkey API client", () => {
  it("does not send SPC fields for standard passkey requests", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({}));
    vi.stubGlobal("fetch", fetchMock);

    const api = new PasskeyApiClient({baseUrl, tenantId: "tenant-id"});

    await api.registrationOptions({token: "token", username: "user"});
    await api.authenticationOptions({token: "token", challengeId: "challenge-id"});

    expect(requestBody(fetchMock, 0)).toEqual({username: "user"});
    expect(requestBody(fetchMock, 1)).toEqual({challengeId: "challenge-id"});
  });
});
