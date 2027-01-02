-- A chave da conversa, para a página a encontrar, e se a linha é da pessoa ou do ASTRO.
alter table memory.heard
  add column session_key text,
  add column role text not null default 'user' check (role in ('user', 'assistant'));

-- O resumo de cada conversa, depois de ela acabar. As mensagens da revisão apagam-se; o resumo fica.
create table memory.talks (
  session_id text primary key,
  session_key text,
  summary text not null check (length(summary) between 1 and 800),
  updated_at timestamptz not null default now(),
  search tsvector not null generated always as (memory.words(summary)) stored
);
create index talks_key on memory.talks (session_key);
create index talks_search on memory.talks using gin (search);
