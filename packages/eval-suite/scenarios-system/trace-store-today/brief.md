# The trace store's tables and keys today

We need a data model of the tables that store agent traces today, with the key columns of each table and every link between them. Show only key columns, not every field.

There are six tables. containers holds the sandboxes that agents run in: id is its primary key, and parent_container_id points at the container it was forked from. pi_agent_sessions holds one row per agent session: id is the primary key, parent_session_id points at the session that started it, container_id names the container it ran in, and prompt_hash names the prompt revision it used. prompt_revisions holds each prompt text once, keyed by hash. agent_runs holds one row per agent run: id is the primary key, parent_run_id points at the run that spawned it, container_id and pi_session_id name its container and session, and inbound_event_id and outbound_event_id name the trace events that started and ended it. trace_events holds every trace event: event_id is the primary key, parent_event_id points at the event that caused it, run_id, container_id and pi_session_id name where it happened, and event_data names the blob that holds its payload. trace_blobs holds each payload once, keyed by hash.

Some links are declared foreign keys, and the database enforces them: containers.parent_container_id, pi_agent_sessions.container_id, pi_agent_sessions.parent_session_id, agent_runs.parent_run_id, agent_runs.container_id and agent_runs.pi_session_id. The other links are plain id columns that only code checks: pi_agent_sessions.prompt_hash, agent_runs.inbound_event_id and outbound_event_id, and every link out of trace_events, including its parent_event_id.

Four tables point at themselves: a container has a parent container, a session a parent session, a run a parent run, and an event a parent event. Each child has at most one parent, and a parent can have many children.

The diagram should make clear which links the database enforces and which only code checks, and it should show the cardinality at both ends of every link: many sessions per container, many runs per session, many events per run, and one blob or prompt revision shared by many rows.
