/** "Remind me later" and "Archive fork" in each menu of a branch (#1589). */
import { createContext, useContext } from "react";
import type { MenuItem } from "../ui/Menu.tsx";

/** The archive items of a branch. Only Chats gives them: no other list keeps archived chats apart. */
export const BranchArchiveItems = createContext<(branchId: string) => readonly MenuItem[]>(() => []);

export function useBranchArchiveItems(): (branchId: string) => readonly MenuItem[] {
  return useContext(BranchArchiveItems);
}
