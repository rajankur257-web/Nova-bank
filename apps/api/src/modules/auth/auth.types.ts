export interface AccessTokenPayload {
  sub: string;
  email: string;
  role: string;
  sid: string;
  tokenType: 'access';
}

export interface StepUpTokenPayload {
  sub: string;
  sid: string;
  action: string;
  tokenType: 'step_up';
}
