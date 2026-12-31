-- Agents can run on Grok, by xAI.
alter table command_center.agents drop constraint agents_provider_check;
alter table command_center.agents add constraint agents_provider_check check (provider in ('anthropic', 'openai', 'xai'));
