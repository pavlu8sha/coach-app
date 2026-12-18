-- #1208. 0024 и 0048 отозвали PUBLIC, но не прямую выдачу anon
-- из ALTER DEFAULT PRIVILEGES. Контракт 0247 разрешает гостю ровно 8 функций.
revoke execute on function public.can_see_team(uuid,text) from anon;
