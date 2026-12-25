import {register} from '../../_lib/auth-api.ts';import type{Env}from'../../_lib/guard.ts';
export const onRequestPost=(ctx:{request:Request;env:Env})=>register(ctx);
