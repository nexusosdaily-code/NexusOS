// Keep success/error feedback visible without mounting the application shell.
export function useToast() {
  return { toast: (message: { title: string; description?: string }) => {
    const output = document.querySelector<HTMLOutputElement>("[data-testid=feedback]")!;
    output.textContent = `${message.title}: ${message.description ?? ""}`;
    // Consecutive losses can produce identical text; expose each notification.
    output.dataset.notification = String(Number(output.dataset.notification) + 1);
  } };
}
