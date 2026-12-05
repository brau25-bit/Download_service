import dotenv from 'dotenv';

const result = dotenv.config();

console.log(result);

console.log("SERIES_PATH:", process.env.SERIES_PATH);