import {
  AuthenticationResponseJSON,
  AuthenticatorAttachment,
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
  RegistrationResponseJSON,
} from "@simplewebauthn/browser";
import {Authenticator} from "./shared";
import {ErrorCode} from "../../types";

export type RegistrationOptsRequest = {
  username?: string;
  displayName?: string;
  authenticatorAttachment?: AuthenticatorAttachment | null;
  useCookies?: boolean;
  securePaymentConfirmation?: boolean;
  instrumentDisplayName?: string;
};

export type RegistrationOptsResponse = {
  challengeId?: string;
  options: PublicKeyCredentialCreationOptionsJSON;
};

export type AuthenticationOptsRequest = {
  challengeId?: string;
  useCookies?: boolean;
  securePaymentConfirmation?: boolean;
};

export type SecurePaymentTransaction = {
  amount: string;
  currency: string;
  payeeName: string;
  payeeOrigin?: string;
  instrumentDisplayName?: string;
};

export type AuthenticationOptsResponse = {
  options: PublicKeyCredentialRequestOptionsJSON;
  challengeId?: string;
  payment?: SecurePaymentTransaction;
  paymentInstruments?: {credentialId: string; displayName: string}[];
};

export type AddAuthenticatorRequest = {
  registrationCredential: RegistrationResponseJSON;
  conditionalCreate?: boolean;
  challengeId?: string;
  useCookies?: boolean;
};

export type AddAuthenticatorResponse = {
  isVerified: boolean;
  accessToken?: string;
  userAuthenticatorId?: string;
  userId?: string;
  userAuthenticator?: Authenticator;
};

export type VerifyRequest = {
  authenticationCredential: AuthenticationResponseJSON;
  deviceId?: string;
  challengeId?: string;
  useCookies?: boolean;
};

export type VerifyResponse = {
  isVerified: boolean;
  accessToken?: string;
  userId?: string;
  userAuthenticatorId?: string;
  username?: string;
  userDisplayName?: string;
};

export type PasskeyAuthenticatorResponse = {
  credentialId: string;
  verifiedAt: string;
};

export type ChallengeRequest = {
  action?: string;
  idempotencyKey?: string;
  useCookies?: boolean;
};

export type ChallengeResponse = {
  challengeId: string;
};

export type ErrorResponse = {
  error: string;
  errorCode?: ErrorCode;
  errorDescription?: string;
};
