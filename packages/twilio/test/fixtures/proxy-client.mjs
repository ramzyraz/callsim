import twilio from 'twilio';

const client = twilio(process.env.SIM_SID, process.env.SIM_TOKEN);
const call = await client.calls.create({ to: 'client:alice', from: '+15550000100', url: process.env.SIM_URL });
const fetched = await client.calls(call.sid).fetch();
console.log(JSON.stringify({ sid: call.sid, status: fetched.status }));
