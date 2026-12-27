"""Opt-in Langfuse. Never export messages, values, tool parameters or user IDs."""
import os,logging
from concurrent.futures import ThreadPoolExecutor

enabled=os.getenv('OPENAGENT_LANGFUSE')=='1'
if enabled:
    from langfuse import get_client
    client=get_client()
    pool=ThreadPoolExecutor(max_workers=1)

def export(trace):
    try:
        with client.start_as_current_observation(as_type='span',name='openagent.turn') as root:
            for e in trace:
                usage=e.get('response',{}).get('usage',{})
                with client.start_as_current_observation(as_type='span',name=e['stage'],
                    metadata={'elapsed_ms':e.get('ms'),'total_tokens':usage.get('total_tokens')}) as child:
                    pass
    except Exception:
        logging.warning('Trace export failed')

def submit(trace):
    if enabled:pool.submit(export,trace)
