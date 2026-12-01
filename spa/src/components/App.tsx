import { Box, Container, Link, Typography } from '@mui/material';
import ProTip from './ProTip';
import ServerTime from './ServerTime';

function Copyright() {
  return (
    <Typography variant='body2' align='center' sx={{ color: 'text.secondary' }}>
      {'Copyright © '}
      <Link color='inherit' href='https://mui.com/'>
        Your Website
      </Link>{' '}
      {new Date().getFullYear()}.
    </Typography>
  );
}

export default function App() {
  return (
    <Container maxWidth='sm'>
      <Box sx={{ my: 4 }}>
        <Typography variant='h4' component='h1' gutterBottom>
          Serverless SPA on AWS
        </Typography>
        <Typography sx={{ mb: 3 }}>
          React and Material UI on S3 and CloudFront, with an API on API Gateway
          and Lambda.
        </Typography>
        <ServerTime />
        <ProTip />
        <Copyright />
      </Box>
    </Container>
  );
}
