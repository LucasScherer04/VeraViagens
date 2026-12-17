const { supabaseFetch } = require('./_lib');

async function safeFetch(path, options) {
    try {
        return await supabaseFetch(path, options);
    } catch (err) {
        return { ok: false, status: 503, error: `Falha de rede: ${err.cause?.code || err.message}` };
    }
}

// Mantém o projeto Supabase (plano Free) ativo.
// O Supabase pausa projetos com pouca atividade de banco em 7 dias, então este
// endpoint faz uma ESCRITA real (upsert na tabela keepalive) e, se a tabela ainda
// não existir, cai para uma leitura em "passageiros".
// É chamado diariamente pelo Vercel Cron (vercel.json).
module.exports = async function handler(req, res) {
    const cronSecret = process.env.CRON_SECRET;
    if (cronSecret && req.headers.authorization !== `Bearer ${cronSecret}`) {
        return res.status(401).json({ error: 'Unauthorized' });
    }

    const now = new Date().toISOString();

    const write = await safeFetch('keepalive?on_conflict=id', {
        method: 'POST',
        headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
        body: [{ id: 1, pinged_at: now, source: 'vercel-cron' }]
    });

    const read = await safeFetch('passageiros?select=id&limit=1');

    if (!write.ok && !read.ok) {
        // 5xx para aparecer como falha nos logs do Cron da Vercel.
        // 521/540 significa projeto Supabase pausado: restaure no painel.
        console.error('[keepalive] falhou', { write: write.error, read: read.error, status: read.status });
        return res.status(502).json({
            ok: false,
            supabaseStatus: read.status,
            writeError: write.error,
            readError: read.error,
            timestamp: now
        });
    }

    if (!write.ok) {
        console.warn('[keepalive] escrita falhou, apenas leitura executada:', write.error);
    }

    return res.status(200).json({
        ok: true,
        write: write.ok,
        read: read.ok,
        ...(write.ok ? {} : { writeError: write.error }),
        timestamp: now
    });
};
