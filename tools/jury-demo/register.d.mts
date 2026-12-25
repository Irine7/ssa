type Rows = Record<string,string|string[]>[];
type Conflict = {account:string;orders:string[];keys:string[]};
export function updateRegister(entries:unknown,holds:unknown,input:unknown):{entries:Rows;holds:Conflict[];conflict?:Conflict};
export function summary(entries:Rows,conflict?:Conflict):unknown;
export function validateResolution(request:unknown,samples:unknown[]):Promise<void>;
