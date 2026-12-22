/**
 * How any part of the page shows a failed action. The toast that shows it is `ErrorToastProvider`
 * in `alerts/`, which knows the button that fixes each error.
 */
import { createContext, useContext } from "react";

type ShowError = (caught: unknown) => void;

export const ShowErrorContext = createContext<ShowError>(() => undefined);

/** The function that shows a failed action to the person. */
export function useShowError(): ShowError {
  return useContext(ShowErrorContext);
}
