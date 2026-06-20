import * as cdk from 'aws-cdk-lib';
import * as apigateway from 'aws-cdk-lib/aws-apigateway';
import * as apigatewayv2 from 'aws-cdk-lib/aws-apigatewayv2';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
import { Construct } from 'constructs';
import { EcsAppConstruct } from './constructs/ecs-app-construct';

export class ApigwAlbStreamStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props?: cdk.StackProps) {
    super(scope, id, props);

    // VPC (Private Subnetのみ、NAT Gatewayなし)
    const vpc = new ec2.Vpc(this, 'Vpc', {
      maxAzs: 2,
      natGateways: 0,
      subnetConfiguration: [
        {
          cidrMask: 24,
          name: 'Private',
          subnetType: ec2.SubnetType.PRIVATE_ISOLATED,
        },
      ],
    });

    // VPC Endpoints
    vpc.addInterfaceEndpoint('EcrDockerEndpoint', {
      service: ec2.InterfaceVpcEndpointAwsService.ECR_DOCKER,
    });
    vpc.addInterfaceEndpoint('EcrEndpoint', {
      service: ec2.InterfaceVpcEndpointAwsService.ECR,
    });
    vpc.addGatewayEndpoint('S3Endpoint', {
      service: ec2.GatewayVpcEndpointAwsService.S3,
    });
    vpc.addInterfaceEndpoint('CloudWatchLogsEndpoint', {
      service: ec2.InterfaceVpcEndpointAwsService.CLOUDWATCH_LOGS,
    });
    vpc.addInterfaceEndpoint('BedrockRuntimeEndpoint', {
      service: ec2.InterfaceVpcEndpointAwsService.BEDROCK_RUNTIME,
    });

    // ECS App
    const ecsApp = new EcsAppConstruct(this, 'EcsApp', {
      vpc,
      appPath: './app',
    });

    // VPC Link Security Group
    const vpcLinkSecurityGroup = new ec2.SecurityGroup(this, 'VpcLinkSecurityGroup', {
      vpc,
      description: 'Security Group for VPC Link',
      allowAllOutbound: false,
    });
    vpcLinkSecurityGroup.connections.allowTo(
      ecsApp.alb,
      ec2.Port.tcp(80),
      'Allow API Gateway VPC Link to reach the private ALB'
    );

    // API Gateway REST API private integration with ALB uses a VPC Link v2.
    // CDK currently exposes this as an API Gateway v2 CloudFormation resource.
    const vpcLink = new apigatewayv2.CfnVpcLink(this, 'VpcLinkV2', {
      name: 'apigw-alb-stream-vpc-link',
      subnetIds: vpc.isolatedSubnets.map(subnet => subnet.subnetId),
      securityGroupIds: [vpcLinkSecurityGroup.securityGroupId],
    });

    const restApiVpcLink = apigateway.VpcLink.fromVpcLinkId(
      this,
      'RestApiVpcLinkV2',
      vpcLink.attrVpcLinkId,
    );

    const stageName = 'test';
    const api = new apigateway.RestApi(this, 'RestApi', {
      restApiName: 'apigw-alb-stream-rest-api',
      description: 'REST API with response streaming through VPC Link v2 to a private ALB',
      endpointConfiguration: {
        types: [apigateway.EndpointType.REGIONAL],
      },
      deployOptions: {
        stageName,
      },
    });

    const proxyResource = api.root.addResource('{proxy+}');
    const proxyMethod = proxyResource.addMethod(
      'ANY',
      new apigateway.Integration({
        type: apigateway.IntegrationType.HTTP_PROXY,
        integrationHttpMethod: 'ANY',
        uri: `http://${ecsApp.alb.loadBalancerDnsName}/{proxy}`,
        options: {
          connectionType: apigateway.ConnectionType.VPC_LINK,
          vpcLink: restApiVpcLink,
          requestParameters: {
            'integration.request.path.proxy': 'method.request.path.proxy',
          },
          responseTransferMode: apigateway.ResponseTransferMode.STREAM,
          timeout: cdk.Duration.seconds(60),
        },
      }),
      {
        authorizationType: apigateway.AuthorizationType.NONE,
        requestParameters: {
          'method.request.path.proxy': true,
        },
      },
    );

    const cfnProxyMethod = proxyMethod.node.defaultChild as apigateway.CfnMethod;
    cfnProxyMethod.addPropertyOverride('Integration.IntegrationTarget', ecsApp.listener.listenerArn);
    api.latestDeployment?.addToLogicalId({
      integrationTarget: ecsApp.listener.listenerArn,
      vpcLinkType: 'V2',
    });

    // Outputs
    new cdk.CfnOutput(this, 'ApiEndpoint', {
      value: api.url,
      description: 'API Gateway endpoint URL',
      exportName: 'ApiEndpoint',
    });

    new cdk.CfnOutput(this, 'RestApiId', {
      value: api.restApiId,
      description: 'REST API ID',
      exportName: 'RestApiId',
    });

    new cdk.CfnOutput(this, 'VpcLinkId', {
      value: vpcLink.attrVpcLinkId,
      description: 'VPC Link v2 ID',
      exportName: 'VpcLinkId',
    });

    new cdk.CfnOutput(this, 'ALBDnsName', {
      value: ecsApp.alb.loadBalancerDnsName,
      description: 'Private ALB DNS Name',
      exportName: 'ALBDnsName',
    });

  }
}
