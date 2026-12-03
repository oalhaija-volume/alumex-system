-- Commit these enum additions before installing the finance workflow migration.
begin;
alter type public.app_role add value if not exists 'Finance Manager';
alter type public.app_role add value if not exists 'Accountant';
alter type public.app_role add value if not exists 'CFO';
commit;
