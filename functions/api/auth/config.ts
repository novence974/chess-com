import {configured,json,type Env} from '../../_lib/guard.ts';
export const onRequestGet=(ctx:{env:Env})=>json({configured:configured(ctx.env),provider:'site'});
