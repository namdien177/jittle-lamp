import { createContext, useContext } from "react";

/** The id a <Field> gives the control inside it, so its label belongs to that control. */
export const FieldControlId = createContext<string | undefined>(undefined);

export function useControlId(id: string | undefined): string | undefined {
  const fieldId = useContext(FieldControlId);
  return id ?? fieldId;
}
