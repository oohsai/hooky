-- Workspaces get a name and a seat limit; each user gets a name and a role
alter table accounts add column name text not null default 'My workspace';
alter table accounts add column max_members int not null default 5;

alter table users add column name text not null default '';
alter table users add column role text not null default 'admin' check (role in ('admin', 'editor', 'viewer'));
-- Marks the users that the demo sign-in buttons may use
alter table users add column demo boolean not null default false;
create index users_account on users (account_id);
