UPDATE roles
SET permissions = permissions & ~((1::bigint << 18) | (1::bigint << 19))
WHERE name = 'Developer';
