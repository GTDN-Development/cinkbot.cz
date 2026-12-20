export type Feedback = {
  action: string;
  error?: string;
  field?: "name" | "email" | "password";
  role?: "clerk" | "accountant";
  success?: string;
  invitationUrl?: string;
  invitationSent?: boolean;
  email?: string;
  name?: string;
};
