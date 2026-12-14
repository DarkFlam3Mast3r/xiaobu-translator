import type { Scope } from './model';
import type { Service } from './client';

export type RecordProgress = {stage:'records'; done:number; total:number};
export type SyncProgress = {stage:'starting'|'settings'} | RecordProgress;

export type CloudState = {
    progress?: SyncProgress;
    service: Service;
    customService: boolean;
    github: boolean;
    email?: string;
    enabled: boolean;
    auto: boolean;
    scope: Scope;
    words: number;
    history: number;
    pending: number;
    last?: number;
    error?: string;
    verify?: boolean;
};
export type Command =
    | {action:'login'|'signup'; email:string; password:string; service:Service}
    | {action:'github'}
    | {action:'recover'; email:string; service:Service}
    | {action:'enable'; scope:Scope; auto:boolean}
    | {action:'pause'|'sync'|'logout'|'state'};
