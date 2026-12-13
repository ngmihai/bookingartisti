import { createNavigation } from "next-intl/navigation";
import { routing } from "./routing";

export const { getPathname, redirect, Link, usePathname, useRouter } = createNavigation(routing);
