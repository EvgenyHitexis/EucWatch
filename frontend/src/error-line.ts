// An error stands beside the control that caused it, in the line named after that control.
export const errorLine = (control: string): string => `<p class="messages" data-error-for="${control}" role="alert"></p>`;
