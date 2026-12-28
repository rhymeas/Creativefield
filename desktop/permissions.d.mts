export function allowed(permission: string, who: "app" | "editor" | "other", mediaTypes: string[]): boolean;
export function guardPermissions(session: { setPermissionRequestHandler(handler: any): void; setPermissionCheckHandler(handler: any): void }, who: (url: string) => "app" | "editor" | "other"): void;
