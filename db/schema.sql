create table if not exists sync_event (
    id bigserial primary key,
    event_id varchar(128) not null,
    event_type varchar(128) not null,
    app_token varchar(128) not null,
    table_id varchar(128) not null,
    record_id varchar(128) not null,
    status varchar(32) not null default 'pending',
    retry_count int not null default 0,
    raw_payload jsonb not null,
    error_message text,
    received_at timestamptz not null default now(),
    processed_at timestamptz
);

create unique index if not exists uk_sync_event_event_id on sync_event(event_id);
create index if not exists idx_sync_event_record on sync_event(app_token, table_id, record_id);
create index if not exists idx_sync_event_status on sync_event(status, received_at);

create table if not exists sync_task (
    id bigserial primary key,
    event_id varchar(128),
    app_token varchar(128) not null,
    table_id varchar(128) not null,
    record_id varchar(128) not null,
    task_type varchar(64) not null default 'sync_feishu_record',
    status varchar(32) not null default 'pending',
    retry_count int not null default 0,
    next_run_at timestamptz not null default now(),
    locked_at timestamptz,
    locked_by varchar(128),
    error_message text,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

create unique index if not exists uk_sync_task_event
    on sync_task(event_id)
    where event_id is not null;

create index if not exists idx_sync_task_pick
    on sync_task(status, next_run_at, id);

create table if not exists feishu_record_sync (
    id bigserial primary key,
    app_token varchar(128) not null,
    table_id varchar(128) not null,
    record_id varchar(128) not null,
    gitlab_project_id bigint,
    gitlab_issue_iid bigint,
    gitlab_issue_url text,
    last_content_hash varchar(128),
    last_sync_status varchar(32) not null default 'never_synced',
    last_sync_summary text,
    last_error_message text,
    last_synced_at timestamptz,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

create unique index if not exists uk_feishu_record_sync_record
    on feishu_record_sync(app_token, table_id, record_id);

create unique index if not exists uk_feishu_record_sync_issue
    on feishu_record_sync(gitlab_project_id, gitlab_issue_iid)
    where gitlab_project_id is not null and gitlab_issue_iid is not null;

create table if not exists sync_run_log (
    id bigserial primary key,
    event_id varchar(128),
    app_token varchar(128) not null,
    table_id varchar(128) not null,
    record_id varchar(128) not null,
    gitlab_project_id bigint,
    gitlab_issue_iid bigint,
    action varchar(32) not null,
    status varchar(32) not null,
    content_hash varchar(128),
    ai_model varchar(128),
    ai_latency_ms int,
    gitlab_latency_ms int,
    error_code varchar(128),
    error_message text,
    created_at timestamptz not null default now()
);

create index if not exists idx_sync_run_log_record on sync_run_log(app_token, table_id, record_id);
create index if not exists idx_sync_run_log_status on sync_run_log(status, created_at);
