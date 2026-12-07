// Retired one-off setup function. Does nothing.
Deno.serve(() => new Response("gone", { status: 410 }));
