import * as cdk from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { ApigwAlbStreamStack } from '../lib/apigw-alb-stream-stack';

test('REST API uses VPC Link v2 ALB private integration with streaming enabled', () => {
  const app = new cdk.App();
  const stack = new ApigwAlbStreamStack(app, 'MyTestStack');
  const template = Template.fromStack(stack);

  template.hasResourceProperties('AWS::ApiGatewayV2::VpcLink', {
    Name: 'apigw-alb-stream-vpc-link',
    SecurityGroupIds: Match.anyValue(),
    SubnetIds: Match.anyValue(),
  });

  template.hasResourceProperties('AWS::ApiGateway::Method', {
    AuthorizationType: 'NONE',
    HttpMethod: 'ANY',
    RequestParameters: {
      'method.request.path.proxy': true,
    },
    Integration: Match.objectLike({
      ConnectionId: Match.anyValue(),
      ConnectionType: 'VPC_LINK',
      IntegrationHttpMethod: 'ANY',
      IntegrationTarget: Match.anyValue(),
      RequestParameters: {
        'integration.request.path.proxy': 'method.request.path.proxy',
      },
      ResponseTransferMode: 'STREAM',
      TimeoutInMillis: 60000,
      Type: 'HTTP_PROXY',
    }),
  });
});
