<?php

namespace App\Support;

class DnsTxtResolver implements TxtResolver
{
    public function txt(string $name): array
    {
        $records = @dns_get_record($name, DNS_TXT);
        if (! is_array($records)) {
            return [];
        }

        return array_values(array_map(fn ($record) => (string) ($record['txt'] ?? implode('', $record['entries'] ?? [])), $records));
    }
}
